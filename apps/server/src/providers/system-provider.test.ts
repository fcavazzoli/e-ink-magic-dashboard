import { readFile } from 'node:fs/promises';
import type { NetworkInterfaceInfo } from 'node:os';

import { deviceInfo, timeClock } from '@magicdashboard/capabilities';
import { testProvider } from '@magicdashboard/plugin-testing';
import { runProvider, type HttpClient } from '@magicdashboard/sdk/provider';
import { describe, expect, it } from 'vitest';

import { createFakeClock } from '../clock/fake-clock.js';
import { createFakeTimers } from '../clock/fake-timers.js';
import { SYSTEM_PROVIDER_ID, adminUrlOf, createSystemProvider, lanAddresses, readServerVersion, roundDownToStep, type SystemHost } from './system-provider.js';

const iface = (address: string, family: 'IPv4' | 'IPv6', internal = false): NetworkInterfaceInfo =>
  ({ address, family, internal, netmask: family === 'IPv4' ? '255.255.255.0' : 'ffff:ffff:ffff:ffff::', mac: '02:00:00:00:00:01', cidr: null, ...(family === 'IPv6' ? { scopeid: 0 } : {}) }) as NetworkInterfaceInfo;

const host: SystemHost = {
  hostname: () => 'magicdashboard',
  networkInterfaces: () => ({
    lo: [iface('127.0.0.1', 'IPv4', true), iface('::1', 'IPv6', true)],
    wlan0: [iface('192.0.2.24', 'IPv4'), iface('fe80::1', 'IPv6'), iface('2001:db8::24', 'IPv6')],
    eth0: [iface('169.254.10.2', 'IPv4'), iface('198.51.100.7', 'IPv4')],
  }),
};

/** An `http` that fails the test if the provider uses it: the system provider has no network. */
const noNetwork: HttpClient = {
  request: () => {
    throw new Error('the system provider must not use the network');
  },
};

const fetchInfo = async (state: { online: boolean; synced: boolean }) => {
  const provider = createSystemProvider({
    network: { isOnline: () => state.online },
    timeSync: { isSynced: () => state.synced }, clock: createFakeClock(),
    version: '1.2.3',
    adminUrl: 'http://magicdashboard.local:8080/',
    host,
  });
  const timers = createFakeTimers(createFakeClock());
  return { provider, result: await runProvider(provider, deviceInfo, { query: {}, config: {}, http: noNetwork, timers }) };
};

describe('system provider (card 1.26)', () => {
  it('fills device.info without the network: host name, LAN addresses, URL, version, network and clock', async () => {
    const { provider, result } = await fetchInfo({ online: true, synced: true });
    expect(provider.manifest.id).toBe(SYSTEM_PROVIDER_ID);
    expect(provider.manifest.hosts).toEqual([]);
    expect(result).toEqual({
      ok: true,
      data: {
        hostname: 'magicdashboard',
        ips: ['192.0.2.24', '198.51.100.7', '2001:db8::24'],
        adminUrl: 'http://magicdashboard.local:8080/',
        version: '1.2.3',
        network: { online: true },
        clock: { synced: true },
      },
    });
  });

  it('with the fake ports "offline" and "not synced", the data shows it', async () => {
    const { result } = await fetchInfo({ online: false, synced: false });
    expect(result.ok && result.data.network).toEqual({ online: false });
    expect(result.ok && result.data.clock).toEqual({ synced: false });
  });

  it('reads the ports at each request: a change shows in the next data', async () => {
    const state = { online: true, synced: false };
    const provider = createSystemProvider({ network: { isOnline: () => state.online }, timeSync: { isSynced: () => state.synced }, clock: createFakeClock(), version: '1', adminUrl: 'http://x/', host });
    const timers = createFakeTimers(createFakeClock());
    const run = () => runProvider(provider, deviceInfo, { query: {}, config: {}, http: noNetwork, timers });
    expect(await run()).toMatchObject({ ok: true, data: { network: { online: true }, clock: { synced: false } } });
    state.online = false;
    state.synced = true;
    expect(await run()).toMatchObject({ ok: true, data: { network: { online: false }, clock: { synced: true } } });
  });

  it('exposes no MAC address, netmask or interface name', async () => {
    const { result } = await fetchInfo({ online: true, synced: true });
    expect(JSON.stringify(result)).not.toMatch(/02:00:00|255\.255|wlan0|eth0|ffff/);
  });
});

describe('lanAddresses', () => {
  it('gives each address one time, IPv4 first, in a fixed order whatever the order of the interfaces', () => {
    const a = lanAddresses({ b: [iface('198.51.100.7', 'IPv4'), iface('2001:db8::24', 'IPv6')], a: [iface('192.0.2.24', 'IPv4'), iface('198.51.100.7', 'IPv4')] });
    const b = lanAddresses({ a: [iface('2001:db8::24', 'IPv6'), iface('198.51.100.7', 'IPv4')], b: [iface('192.0.2.24', 'IPv4')] });
    expect(a).toEqual(['192.0.2.24', '198.51.100.7', '2001:db8::24']);
    expect(b).toEqual(a);
  });

  it('gives no address when the device has only loopback and link-local addresses', () => {
    expect(lanAddresses({ lo: [iface('127.0.0.1', 'IPv4', true)], wlan0: [iface('169.254.1.1', 'IPv4'), iface('FE80::abcd', 'IPv6')] })).toEqual([]);
  });
});

describe('adminUrlOf', () => {
  it('uses the first allowed host and the port', () => {
    expect(adminUrlOf({ allowedHosts: ['magicdashboard.local', '192.0.2.24'], bindHost: '0.0.0.0', port: 8080 })).toBe('http://magicdashboard.local:8080/');
  });

  it('leaves out port 80 and uses bindHost when no host is allowed', () => {
    expect(adminUrlOf({ allowedHosts: [], bindHost: '127.0.0.1', port: 80 })).toBe('http://127.0.0.1/');
  });
});

describe('readServerVersion', () => {
  it('reads the version of the package.json of the server', async () => {
    const urls: string[] = [];
    const version = await readServerVersion((url) => {
      urls.push(url.pathname);
      return Promise.resolve('{"name":"@magicdashboard/server","version":"4.5.6"}');
    });
    expect(version).toBe('4.5.6');
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/\/apps\/server\/package\.json$/);
    // The real file of this module's package.
    const real = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8')) as { name: string; version: string };
    expect(real.name).toBe('@magicdashboard/server');
    expect(await readServerVersion()).toBe(real.version);
  });

  it('gives 0.0.0 when the file cannot be read or has no version', async () => {
    expect(await readServerVersion(() => Promise.reject(new Error('ENOENT')))).toBe('0.0.0');
    expect(await readServerVersion(() => Promise.resolve('{}'))).toBe('0.0.0');
  });
});

describe('time.clock of the system provider (card 2.19)', () => {
  const clockProvider = (wall: string, state = { synced: true }) => {
    const clock = createFakeClock({ wall });
    const provider = createSystemProvider({ network: { isOnline: () => true }, timeSync: { isSynced: () => state.synced }, clock, version: '1', adminUrl: 'http://x/', host });
    const timers = createFakeTimers(createFakeClock());
    const run = (query: Record<string, unknown> = {}) => runProvider(provider, timeClock, { query, config: {}, http: noNetwork, timers });
    return { clock, run, state };
  };

  it('gives the wall-clock time of the injected clock, rounded down to the step of the query', async () => {
    const { run } = clockProvider('2026-12-09T23:59:59.999Z');
    expect(await run()).toEqual({ ok: true, data: { time: '2026-12-09T23:55:00.000Z' } });
    expect(await run({ stepMinutes: 2 })).toEqual({ ok: true, data: { time: '2026-12-09T23:58:00.000Z' } });
    expect(await run({ stepMinutes: 15 })).toEqual({ ok: true, data: { time: '2026-12-09T23:45:00.000Z' } });
    expect(await run({ stepMinutes: 30 })).toEqual({ ok: true, data: { time: '2026-12-09T23:30:00.000Z' } });
    expect(await run({ stepMinutes: 60 })).toEqual({ ok: true, data: { time: '2026-12-09T23:00:00.000Z' } });
  });

  it('gives the same data for each request in one step, and new data at the start of the next step', async () => {
    const { clock, run } = clockProvider('2026-12-09T12:05:00.000Z');
    const first = await run();
    clock.advanceWall(4 * 60_000 + 59_999);
    expect(await run()).toEqual(first);
    clock.advanceWall(1);
    expect(await run()).toEqual({ ok: true, data: { time: '2026-12-09T12:10:00.000Z' } });
  });

  it('gives no data with an unsynced clock (error no_recent_data), and data again after the sync', async () => {
    const { run, state } = clockProvider('2026-12-09T12:07:00.000Z', { synced: false });
    expect(await run()).toMatchObject({ ok: false, error: { code: 'no_recent_data' } });
    state.synced = true;
    expect(await run()).toEqual({ ok: true, data: { time: '2026-12-09T12:05:00.000Z' } });
  });

  it('rounds on the Unix epoch: a step of 60 min starts on the UTC hour', () => {
    expect(roundDownToStep(new Date('2026-12-09T05:44:00.000Z'), 60)).toBe('2026-12-09T05:00:00.000Z');
  });
});

describe('system provider with the provider kit (card 1.35)', () => {
  it('gives valid device.info and time.clock and sends no request, so no host and no 401/429/timeout can reach it', async () => {
    const provider = createSystemProvider({
      network: { isOnline: () => true },
      timeSync: { isSynced: () => true },
      clock: createFakeClock(),
      version: '1.2.3',
      adminUrl: 'http://magicdashboard.local:8080/',
      host,
    });
    const report = await testProvider(provider, {
      cases: [
        { name: 'device', capability: deviceInfo, query: {} },
        { name: 'clock', capability: timeClock, query: { stepMinutes: 5 } },
      ],
    });
    expect(report.problems).toEqual([]);
    const noRequest = { requests: 0, errors: { '401': 'not-applicable', '429': 'not-applicable', timeout: 'not-applicable' } };
    expect(report.cases).toEqual([
      { name: 'device', ...noRequest },
      { name: 'clock', ...noRequest },
    ]);
  });
});
