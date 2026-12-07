import type { NetworkInterfaceInfo } from 'node:os';

import type { DomainEvent } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { createFakeClock } from '../clock/fake-clock.js';
import { createFakeTimers } from '../clock/fake-timers.js';
import { createLogger } from '../logger/logger.js';
import { createNetworkMonitor, defaultRouteInterfaces, sampleOnline, type NetworkSources } from './network-monitor.js';

// The text of /proc/net/route of a Linux host with a default route on wlan0 (the kernel pads the
// columns with tabs and ends each line with spaces).
const HEADER = 'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT                                                       ';
const DEFAULT_WLAN0 = 'wlan0\t00000000\t0101A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0                                                                               ';
const LAN_WLAN0 = 'wlan0\t0001A8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0                                                                               ';
const ROUTES_ONLINE = `${HEADER}\n${DEFAULT_WLAN0}\n${LAN_WLAN0}\n`;
const ROUTES_NO_DEFAULT = `${HEADER}\n${LAN_WLAN0}\n`;

const iface = (address: string, family: 'IPv4' | 'IPv6', internal = false): NetworkInterfaceInfo =>
  ({ address, family, internal, netmask: '255.255.255.0', mac: '02:00:00:00:00:01', cidr: null, ...(family === 'IPv6' ? { scopeid: 0 } : {}) }) as NetworkInterfaceInfo;

const LO = { lo: [iface('127.0.0.1', 'IPv4', true)] };
const WLAN0_UP = { ...LO, wlan0: [iface('192.168.1.20', 'IPv4'), iface('fe80::1', 'IPv6')] };

type SourceState = { routes: string; interfaces: Record<string, NetworkInterfaceInfo[] | undefined>; operState?: string; fail?: boolean };

/** Sources that a test changes: the routes, the interfaces, the link state, or a read that throws. */
const fakeSources = (state: SourceState): NetworkSources => ({
  readRoutes: () => {
    if (state.fail === true) throw new Error('ENOENT: /proc/net/route');
    return state.routes;
  },
  interfaces: () => state.interfaces,
  operState: () => state.operState ?? 'up',
});

describe('one network sample (card 2.4)', () => {
  it('finds the interface of the default route that is up', () => {
    expect(defaultRouteInterfaces(ROUTES_ONLINE)).toEqual(['wlan0']);
    expect(defaultRouteInterfaces(ROUTES_NO_DEFAULT)).toEqual([]);
    // A default route without the flag RTF_UP does not count.
    expect(defaultRouteInterfaces(`${HEADER}\n${DEFAULT_WLAN0.replace('\t0003\t', '\t0002\t')}\n`)).toEqual([]);
    expect(defaultRouteInterfaces('')).toEqual([]);
  });

  it('is online only with a default route and an IPv4 LAN address on the same interface', () => {
    expect(sampleOnline(fakeSources({ routes: ROUTES_ONLINE, interfaces: WLAN0_UP }))).toBe(true);
    expect(sampleOnline(fakeSources({ routes: ROUTES_NO_DEFAULT, interfaces: WLAN0_UP }))).toBe(false);
    // The route stays a short time after the address goes (DHCP lease lost): offline.
    expect(sampleOnline(fakeSources({ routes: ROUTES_ONLINE, interfaces: LO }))).toBe(false);
    // A link-local IPv4 address (no DHCP) is not a LAN address.
    expect(sampleOnline(fakeSources({ routes: ROUTES_ONLINE, interfaces: { ...LO, wlan0: [iface('169.254.3.4', 'IPv4')] } }))).toBe(false);
    // The kernel can keep the route and the address after the link goes down: the link state decides.
    expect(sampleOnline(fakeSources({ routes: ROUTES_ONLINE, interfaces: WLAN0_UP, operState: 'down' }))).toBe(false);
    expect(sampleOnline(fakeSources({ routes: ROUTES_ONLINE, interfaces: WLAN0_UP, operState: 'dormant' }))).toBe(false);
    // A driver that never sets the state gives `unknown`: the route and the address decide.
    expect(sampleOnline(fakeSources({ routes: ROUTES_ONLINE, interfaces: WLAN0_UP, operState: 'unknown' }))).toBe(true);
    // An address on a different interface than the default route does not count.
    expect(sampleOnline(fakeSources({ routes: ROUTES_ONLINE, interfaces: { ...LO, eth0: [iface('192.168.1.21', 'IPv4')] } }))).toBe(false);
  });
});

describe('network monitor (card 2.4)', () => {
  const setup = (initial: SourceState) => {
    const clock = createFakeClock({ wall: '2026-12-07T10:00:00.000Z' });
    const timers = createFakeTimers(clock);
    const state = { ...initial };
    const published: DomainEvent[] = [];
    const bus = { publish: (event: DomainEvent) => void published.push(event) };
    const lines: Record<string, unknown>[] = [];
    const logger = createLogger({ clock, level: 'info', destination: { write: (chunk: string) => void lines.push(JSON.parse(chunk) as Record<string, unknown>) } });
    const monitor = createNetworkMonitor({ sources: fakeSources(state), bus, timers, clock, logger, pollMs: 5_000, debounceMs: 10_000 });
    const advance = (ms: number) => timers.advance(ms);
    return { clock, timers, state, published, lines, monitor, advance };
  };

  it('has its first answer when it is made, without an event and without a wait, and samples only after start', () => {
    const t = setup({ routes: ROUTES_ONLINE, interfaces: WLAN0_UP });
    expect(t.monitor.isOnline()).toBe(true);
    t.state.routes = ROUTES_NO_DEFAULT;
    t.advance(60_000);
    expect(t.monitor.isOnline()).toBe(true);
    t.monitor.start();
    t.advance(15_000);
    expect(t.monitor.isOnline()).toBe(false);
    expect(t.published).toEqual([{ type: 'network.changed', online: false }]);
  });

  it('changes the answer only after the debounce, and publishes network.changed one time with the change', () => {
    const t = setup({ routes: ROUTES_ONLINE, interfaces: WLAN0_UP });
    t.monitor.start();
    const start = t.clock.monotonicNow();
    t.state.routes = ROUTES_NO_DEFAULT; // seen by the poll at +5 s
    t.advance(14_000);
    expect(t.monitor.isOnline()).toBe(true);
    expect(t.published).toEqual([]);
    t.advance(1_000); // the poll at +15 s: 10 s after the first offline sample
    expect(t.monitor.isOnline()).toBe(false);
    expect(t.published).toEqual([{ type: 'network.changed', online: false }]);
    expect(t.clock.monotonicNow() - start).toBe(15_000);

    t.advance(60_000);
    expect(t.published).toHaveLength(1);

    t.state.routes = ROUTES_ONLINE;
    t.advance(15_000);
    expect(t.monitor.isOnline()).toBe(true);
    expect(t.published).toEqual([
      { type: 'network.changed', online: false },
      { type: 'network.changed', online: true },
    ]);
    expect(t.lines.filter((line) => line['msg'] === 'network changed').map((line) => line['online'])).toEqual([false, true]);
  });

  it('ignores a short drop: a sample that comes back before the debounce cancels the wait', () => {
    const t = setup({ routes: ROUTES_ONLINE, interfaces: WLAN0_UP });
    t.monitor.start();
    t.state.routes = ROUTES_NO_DEFAULT;
    t.advance(5_000); // one offline sample
    t.state.routes = ROUTES_ONLINE;
    t.advance(5_000); // one online sample
    t.state.routes = ROUTES_NO_DEFAULT;
    t.advance(5_000); // offline again: the wait starts again
    t.state.routes = ROUTES_ONLINE;
    t.advance(60_000);
    expect(t.monitor.isOnline()).toBe(true);
    expect(t.published).toEqual([]);
  });

  it('says offline when a source cannot be read, and logs the failure one time', () => {
    const t = setup({ routes: ROUTES_ONLINE, interfaces: WLAN0_UP, fail: true });
    t.monitor.start();
    expect(t.monitor.isOnline()).toBe(false);
    t.advance(60_000);
    expect(t.lines.filter((line) => line['level'] === 40)).toHaveLength(1);
    expect(t.published).toEqual([]);

    t.state.fail = false;
    t.advance(15_000);
    expect(t.monitor.isOnline()).toBe(true);
    expect(t.published).toEqual([{ type: 'network.changed', online: true }]);
  });

  it('samples nothing and publishes nothing after stop', () => {
    const t = setup({ routes: ROUTES_ONLINE, interfaces: WLAN0_UP });
    t.monitor.start();
    t.monitor.stop();
    expect(t.timers.pending()).toBe(0);
    t.state.routes = ROUTES_NO_DEFAULT;
    t.advance(60_000);
    expect(t.monitor.isOnline()).toBe(true);
    expect(t.published).toEqual([]);
  });
});
