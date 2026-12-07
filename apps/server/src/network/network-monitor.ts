import { readFileSync } from 'node:fs';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

import type { Timers } from '@magicdashboard/sdk/provider';
import type { Clock } from '@magicdashboard/types';

import type { EventBus } from '../bus/event-bus.js';
import type { Logger } from '../logger/logger.js';
import { lanAddresses } from '../providers/system-provider.js';
import type { NetworkStatus } from './network-status.js';

/** The time between two samples of the network monitor [PROPOSED, ADR-0018]. */
export const NETWORK_POLL_MS = 5_000;
/** A new answer must stay for this time before the monitor accepts it [PROPOSED, ADR-0018]. */
export const NETWORK_DEBOUNCE_MS = 10_000;

/** The Linux routing table of IPv4 (`/proc/net/route`). */
export const PROC_NET_ROUTE = '/proc/net/route';

/**
 * The reads of the network monitor. The real ones read the kernel (no process, no shell, no
 * native module, no packet); the tests give fakes. A read can throw: the monitor then says "offline".
 */
export type NetworkSources = {
  /** The text of `/proc/net/route`. */
  readRoutes(): string;
  /** The interfaces and their addresses (`os.networkInterfaces()`). */
  interfaces(): Record<string, NetworkInterfaceInfo[] | undefined>;
  /** The operational state of an interface (`/sys/class/net/<name>/operstate`, for example `up` or `down`). */
  operState(name: string): string;
};

/** The interface names that `/sys/class/net/<name>` can have: no `/` and no `..`. */
const INTERFACE_NAME = /^[A-Za-z0-9_.:@-]{1,15}$/;

/** The sources of the Pi (Linux): `/proc/net/route`, `os.networkInterfaces()` and `/sys/class/net/<name>/operstate`. */
export const linuxNetworkSources: NetworkSources = {
  readRoutes: () => readFileSync(PROC_NET_ROUTE, 'utf8'),
  interfaces: () => networkInterfaces(),
  operState: (name) => {
    if (!INTERFACE_NAME.test(name) || name === '.' || name === '..') throw new Error(`not an interface name: ${JSON.stringify(name)}`);
    return readFileSync(`/sys/class/net/${name}/operstate`, 'utf8').trim();
  },
};

/**
 * The operational states (RFC 2863, as Linux gives them) that say the link can carry packets.
 * Some drivers never set the state and give `unknown`: the route and the address then decide.
 */
const LINK_UP_STATES = new Set(['up', 'unknown']);

const RTF_UP = 0x1;

/**
 * The interfaces with an IPv4 default route that is up: a row of `/proc/net/route` with the
 * destination `00000000`, the mask `00000000` and the flag `RTF_UP`. The first line is the header.
 */
export const defaultRouteInterfaces = (routes: string): string[] => {
  const names = new Set<string>();
  for (const line of routes.split('\n').slice(1)) {
    const columns = line.trim().split(/\s+/);
    if (columns.length < 8) continue;
    const [iface, destination, , flags, , , , mask] = columns;
    if (iface === undefined || destination !== '00000000' || mask !== '00000000') continue;
    if ((Number.parseInt(flags ?? '', 16) & RTF_UP) === 0) continue;
    names.add(iface);
  }
  return [...names];
};

/**
 * One sample: "online" when an interface with an IPv4 default route that is up also has an IPv4
 * address that is not loopback and not link-local, and its link is up (`operstate` `up` or
 * `unknown`; the kernel can keep the route and the address after the link goes down). It says
 * nothing about the internet past the router (no probe of an external host) and it ignores a
 * network with only IPv6 [PROPOSED, ADR-0018].
 */
export const sampleOnline = (sources: NetworkSources): boolean => {
  const routed = defaultRouteInterfaces(sources.readRoutes());
  if (routed.length === 0) return false;
  const interfaces = sources.interfaces();
  return routed.some(
    (name) => lanAddresses({ [name]: interfaces[name] }).some((address) => !address.includes(':')) && LINK_UP_STATES.has(sources.operState(name)),
  );
};

/** A `NetworkStatus` that the server starts and stops. */
export interface NetworkMonitor extends NetworkStatus {
  /** Samples each `pollMs`. (The first sample is taken when the monitor is made.) */
  start(): void;
  /** No sample and no event after this call. */
  stop(): void;
}

export type NetworkMonitorOptions = {
  sources: NetworkSources;
  bus: Pick<EventBus, 'publish'>;
  timers: Timers;
  /** For the debounce: `monotonicNow()` only (AGENTS.md rule 13). */
  clock: Clock;
  logger: Logger;
  /** Default: `NETWORK_POLL_MS`. */
  pollMs?: number;
  /** Default: `NETWORK_DEBOUNCE_MS`. */
  debounceMs?: number;
};

/**
 * The real `NetworkStatus` (card 2.4). It samples the sources on the injected timers. A sample
 * that differs from the accepted answer must stay the same for `debounceMs` (monotonic time);
 * then the monitor changes the answer of `isOnline()` and publishes `network.changed` in the same
 * step, one time for each change. A sample that goes back to the accepted answer cancels the
 * wait. The first answer is the sample taken when the monitor is made (no debounce, no event):
 * `isOnline()` never changes without `network.changed`.
 */
export function createNetworkMonitor(options: NetworkMonitorOptions): NetworkMonitor {
  const { sources, bus, timers, clock, logger } = options;
  const pollMs = options.pollMs ?? NETWORK_POLL_MS;
  const debounceMs = options.debounceMs ?? NETWORK_DEBOUNCE_MS;

  let running = false;
  let cancel: (() => void) | undefined;
  /** The monotonic time of the first sample that differed from `online`, or `undefined`. */
  let differentSince: number | undefined;
  /** A source failed at the last sample: the next failure is not logged again. */
  let failing = false;

  const sample = (): boolean => {
    try {
      const value = sampleOnline(sources);
      if (failing) logger.info('network monitor: the sources can be read again');
      failing = false;
      return value;
    } catch (error) {
      if (!failing) logger.warn({ err: error }, 'network monitor: a source cannot be read, the network is "offline"');
      failing = true;
      return false;
    }
  };

  let online = sample();

  const poll = (): void => {
    if (!running) return;
    const value = sample();
    const now = clock.monotonicNow();
    if (value === online) {
      differentSince = undefined;
    } else if (differentSince === undefined) {
      differentSince = now;
    }
    if (differentSince !== undefined && now - differentSince >= debounceMs) {
      online = value;
      differentSince = undefined;
      logger.info({ online }, 'network changed');
      bus.publish({ type: 'network.changed', online });
    }
    cancel = timers.after(pollMs, poll);
  };

  return {
    isOnline: () => online,
    start() {
      if (running) return;
      running = true;
      differentSince = undefined;
      logger.info({ online, pollMs, debounceMs }, 'network monitor started');
      cancel = timers.after(pollMs, poll);
    },
    stop() {
      running = false;
      cancel?.();
      cancel = undefined;
    },
  };
}
