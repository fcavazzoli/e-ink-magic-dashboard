import { readFile } from 'node:fs/promises';
import { hostname, networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

import { deviceInfo, timeClock } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth } from '@magicdashboard/sdk/manifest';
import { ProviderError, defineProvider, fetcher, z, type AnyProvider } from '@magicdashboard/sdk/provider';
import type { Clock, ProviderId } from '@magicdashboard/types';

import type { TimeSync } from '../clock/time-sync.js';
import type { ServerConfig } from '../config/server-config.js';
import type { NetworkStatus } from '../network/network-status.js';

/** The id of the system provider (card 1.26). */
export const SYSTEM_PROVIDER_ID = 'system' as ProviderId;

/** The parts of `node:os` that the system provider reads. Tests give fixed values. */
export type SystemHost = {
  hostname(): string;
  networkInterfaces(): Record<string, NetworkInterfaceInfo[] | undefined>;
};

export type SystemProviderOptions = {
  /** The same `NetworkStatus` as the scheduler: `network.online` of the data. */
  network: NetworkStatus;
  /** The same `TimeSync` as the clock: `clock.synced` of `device.info`; `time.clock` gives data only when it says "synced". */
  timeSync: TimeSync;
  /** The clock of the server: `time.clock` reads its wall-clock time (never `Date`, AGENTS.md rule 13). */
  clock: Pick<Clock, 'wallNow'>;
  /** The version of the server (`readServerVersion`). */
  version: string;
  /** The URL of the editor on the LAN (`adminUrlOf(config)`). */
  adminUrl: string;
  /** Default: `node:os`. */
  host?: SystemHost;
};

const nodeHost: SystemHost = { hostname, networkInterfaces };

const isLinkLocal = (info: NetworkInterfaceInfo): boolean =>
  info.family === 'IPv4' ? info.address.startsWith('169.254.') : /^fe[89ab][0-9a-f]:/i.test(info.address);

/**
 * The IP addresses of the device on the LAN: no loopback (`internal`) and no link-local address
 * (the editor cannot use them), each address one time, the IPv4 addresses first, then in text
 * order. A fixed order, so the data (and its hash) does not change between two requests
 * [PROPOSED, ADR-0018]. Only the address: no MAC address, no netmask, no interface name.
 */
export const lanAddresses = (interfaces: Record<string, NetworkInterfaceInfo[] | undefined>): string[] => {
  const addresses = new Set<string>();
  for (const infos of Object.values(interfaces)) {
    for (const info of infos ?? []) if (!info.internal && !isLinkLocal(info)) addresses.add(info.address);
  }
  const v4 = (address: string) => (address.includes(':') ? 1 : 0);
  return [...addresses].sort((a, b) => v4(a) - v4(b) || (a < b ? -1 : a > b ? 1 : 0));
};

/**
 * The URL of the editor that the system screens show: `http://` + the first `allowedHosts` value
 * (else `bindHost`) + `:port` (no port for 80) + `/` [PROPOSED, ADR-0018]. In production
 * `allowedHosts` must have the name that the LAN uses (for example `magicdashboard.local`): the
 * API accepts only those names in `Host`, so the URL always works with the API.
 */
export const adminUrlOf = (config: Pick<ServerConfig, 'allowedHosts' | 'bindHost' | 'port'>): string => {
  const host = config.allowedHosts[0] ?? config.bindHost;
  return `http://${host}${config.port === 80 ? '' : `:${config.port}`}/`;
};

/**
 * The `version` of the `package.json` of `apps/server`. The file is two folders above this module
 * in `src/providers` and in `dist/providers`. A file that cannot be read or has no version gives
 * `0.0.0`: the status screen must not stop the start-up.
 */
export const readServerVersion = async (read: (url: URL) => Promise<string> = (url) => readFile(url, 'utf8')): Promise<string> => {
  try {
    const parsed = z.object({ version: z.string().min(1) }).safeParse(JSON.parse(await read(new URL('../../package.json', import.meta.url))));
    return parsed.success ? parsed.data.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
};

/**
 * The wall-clock time rounded down to a step of `stepMinutes`, as ISO 8601 UTC (`time.clock`,
 * card 2.19). A step starts at a multiple of the step from the Unix epoch [PROPOSED, ADR-0018].
 */
export const roundDownToStep = (wall: Date, stepMinutes: number): string => {
  const stepMs = stepMinutes * 60_000;
  return new Date(Math.floor(wall.getTime() / stepMs) * stepMs).toISOString();
};

/** The manifest of the system provider: no auth, no host (no network), no quota, no configuration. */
export const systemProviderManifest = defineProviderManifest({
  id: SYSTEM_PROVIDER_ID,
  name: { es: 'Sistema', en: 'System' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: [],
  quota: {},
  provides: [deviceInfo, timeClock],
});

/**
 * The system provider (card 1.26, architecture §6 "System screens"): it fills `device.info` from
 * this device, without an external network. It also fills `time.clock` (card 2.19 [PROPOSED])
 * from the injected clock. With an unsynced clock the wall-clock time is not true (the Pi has no
 * hardware clock), so `time.clock` gives no data: the error `no_recent_data`, which the runner
 * does not retry [PROPOSED, ADR-0018]. The scheduler requests the key again at `time.synced`. It never uses its `http`. It reads the injected
 * `NetworkStatus` and `TimeSync` ports at each request, so with the fake ports "offline" and
 * "not synced" the data shows it. The data has only the fields of the capability (the runner
 * validates it): no secret and no other information about the device (AGENTS.md rule 9).
 */
export const createSystemProvider = (options: SystemProviderOptions): AnyProvider => {
  const host = options.host ?? nodeHost;
  return defineProvider(systemProviderManifest, {
    fetch: {
      [deviceInfo.id]: fetcher(deviceInfo, () =>
        Promise.resolve({
          hostname: host.hostname(),
          ips: lanAddresses(host.networkInterfaces()),
          adminUrl: options.adminUrl,
          version: options.version,
          network: { online: options.network.isOnline() },
          clock: { synced: options.timeSync.isSynced() },
        }),
      ),
      [timeClock.id]: fetcher(timeClock, ({ query }) => {
        if (!options.timeSync.isSynced()) {
          return Promise.reject(new ProviderError('no_recent_data', 'The wall-clock time is not synchronized.'));
        }
        return Promise.resolve({ time: roundDownToStep(options.clock.wallNow(), query.stepMinutes) });
      }),
    },
  });
};
