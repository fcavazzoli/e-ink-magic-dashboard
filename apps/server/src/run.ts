import type { Clock } from '@magicdashboard/types';

import { createHostClock } from './clock/host-clock.js';
import { createSystemdTimeSync } from './clock/systemd-time-sync.js';
import { createDevelopmentTimeSync, type TimeSyncWatch } from './clock/time-sync.js';
import { loadServerConfig, type LoadServerConfigOptions, type ServerConfig } from './config/server-config.js';
import { createServer, type CreateServerOptions, type Server } from './server.js';

/** The signals that stop the server cleanly. */
export const STOP_SIGNALS = ['SIGTERM', 'SIGINT'] as const;
export type StopSignal = (typeof STOP_SIGNALS)[number];

export type RunServerOptions = {
  env: LoadServerConfigOptions['env'];
  readFile?: LoadServerConfigOptions['readFile'];
  /** Calls `handler` one time when the process gets the signal (`process.once`). */
  onSignal: (signal: StopSignal, handler: () => void) => void;
  /** One line for the person who started the server (start-up errors). */
  stderr: (line: string) => void;
  /**
   * Default: in the environment `production` on Linux (the Pi, `NODE_ENV=production`) the marker of
   * systemd-timesyncd (`createSystemdTimeSync`, card 2.3), else the development `TimeSync`
   * (always synced: `pnpm dev:server` on macOS). The server watches it for `time.synced`.
   */
  timeSync?: (config: ServerConfig) => TimeSyncWatch;
  /** Default: `createHostClock` with the `TimeSync` above. */
  clock?: (config: ServerConfig, timeSync: TimeSyncWatch) => Clock;
  /** Called after `start()` resolves (the HTTP server listens). `pnpm dev:server` prints the URL. */
  onStarted?: (server: Server) => void;
  /** The other options of `createServer` (tests). Not the test-only transport `http` (card 2.17): a process never replaces the client of card 1.17. */
  server?: Omit<CreateServerOptions, 'config' | 'clock' | 'timeSyncWatch' | 'http'>;
};

// The same selection as the network monitor (card 2.4): the real source only in production on Linux.
const defaultTimeSync = (config: ServerConfig): TimeSyncWatch =>
  config.environment === 'production' && process.platform === 'linux' ? createSystemdTimeSync() : createDevelopmentTimeSync();

/**
 * The life of the server process: config → signal handlers → `createServer` (lock, backup →
 * migrate) → `start()` → wait for SIGTERM or SIGINT → `stop()`. A signal during `createServer`
 * skips `start()`. Resolves the exit code: 1 if the start-up fails (the message names the field
 * or the file) or if a stop step fails (the lock is still released), 0 after a clean stop.
 * `start()` makes the HTTP API (card 1.25) listen; `stop()` closes it first.
 */
export async function runServer(options: RunServerOptions): Promise<number> {
  let config: ServerConfig;
  try {
    config = await loadServerConfig({ env: options.env, ...(options.readFile === undefined ? {} : { readFile: options.readFile }) });
  } catch (error) {
    options.stderr(error instanceof Error ? error.message : String(error));
    return 1;
  }

  // The signal handlers are set before `createServer`: a SIGTERM or SIGINT during the lock, the
  // migration or the start-up does not kill the process; the server stops cleanly after the step
  // in progress, and it does not start if the signal came before `start()`.
  let received: StopSignal | undefined;
  const stopRequested = new Promise<StopSignal>((resolve) => {
    for (const signal of STOP_SIGNALS) {
      options.onSignal(signal, () => {
        received ??= signal;
        resolve(signal);
      });
    }
  });

  const timeSync = (options.timeSync ?? defaultTimeSync)(config);
  const clock = (options.clock ?? ((_config, sync) => createHostClock({ timeSync: sync })))(config, timeSync);
  let server;
  try {
    server = await createServer({ ...options.server, config, clock, timeSyncWatch: timeSync });
  } catch (error) {
    options.stderr(`The server did not start: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  try {
    if (received === undefined) {
      await server.start();
      options.onStarted?.(server);
    }
    const signal = await stopRequested;
    server.logger.info({ signal }, 'stop signal received');
  } catch (error) {
    // The coordinator and scheduler failures already stopped the server; a different failure of
    // `start()` did not. `stop()` gives the same promise for each call: the lock is released.
    await server.stop().catch(() => undefined);
    options.stderr(`The server did not start: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  try {
    await server.stop();
  } catch (error) {
    options.stderr(`The server did not stop cleanly: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  return 0;
}
