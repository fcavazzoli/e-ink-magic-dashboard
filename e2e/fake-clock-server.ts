import { setImmediate as tick } from 'node:timers/promises';

// The fake clock and the fake timers are test doubles of the server: the package does not export
// them, so the E2E harness imports the built files by path (the build of `pnpm e2e` makes them).
// Only this harness and the server tests use them: no entry of the server and no API route can
// change the clock [PROPOSED, ADR-0018, row "Editor E2E"].
import { createFakeClock } from '../apps/server/dist/clock/fake-clock.js';
import { createFakeTimers } from '../apps/server/dist/clock/fake-timers.js';
import { loadServerConfig } from '../apps/server/dist/config/server-config.js';
import { createServer, type Server } from '../apps/server/dist/server.js';
import { dashboardSchema } from '../packages/types/dist/index.js';

/** The wall-clock time of the fake clock at the monotonic time 0. */
export const FAKE_WALL_START_MS = Date.parse('2026-06-01T09:00:00.000Z');

export type FakeClockServer = {
  readonly server: Server;
  /** The `http://127.0.0.1:<port>` of the API and of the built editor. */
  readonly origin: string;
  /** The monotonic time of the fake clock, in ms. */
  monotonicNow(): number;
  /** The wall-clock time of the fake clock: it moves together with the monotonic time. */
  wallNow(): Date;
  /**
   * Moves the fake time forward by `ms`, one second at a time, and after each second lets the
   * bus, the requests, the renders and the file writes end. Nothing waits for real time.
   */
  advance(ms: number): Promise<void>;
  /** Lets the work in progress end, with no change of the time. */
  settle(): Promise<void>;
  /** The log lines of the server (debug level), for the report of a failed test. */
  logs(): string;
  stop(): Promise<void>;
};

const SECOND = 1_000;

/**
 * The server of card 1.24 in the process of the Playwright test, with `createServer({ clock })`
 * and a fake clock (card 1.34) [PROPOSED, ADR-0018, row "Editor E2E"]. The built server of
 * `startServer` runs as a child process with the real clock; this one runs here, so that the test
 * moves the time of the coordinator (the 180 s cooldown of `simulateHatE`) with a function call
 * and not with a route of the API. The configuration comes from the same loader as the server
 * process: the development environment, the file profile, `dataDir` and `port` of the test.
 * The wall-clock time is the start time plus the monotonic time: the two never disagree.
 */
/**
 * `dashboards`: the JSON of the dashboards that the store has before the start, in this order (the
 * first one is active). `resolver`: the DNS port of the provider `http` (default: the system DNS);
 * the offline test of card 1.38 gives one that answers no lookup.
 */
export async function startFakeClockServer(options: {
  dataDir: string;
  port: number;
  simulateHatE: boolean;
  dashboards: readonly unknown[];
  resolver?: (hostname: string) => Promise<readonly { address: string; family: 4 | 6 }[]>;
}): Promise<FakeClockServer> {
  const fake = createFakeClock({ bootId: 'e2e-fake-boot' });
  const timers = createFakeTimers(fake);
  const clock = { ...fake, wallNow: () => new Date(FAKE_WALL_START_MS + fake.monotonicNow()) };
  const config = await loadServerConfig({
    env: {
      MAGICDASHBOARD_DATA_DIR: options.dataDir,
      MAGICDASHBOARD_PORT: String(options.port),
      MAGICDASHBOARD_SIMULATE_HAT_E: String(options.simulateHatE),
      NODE_ENV: 'development',
    },
  });
  const logs: string[] = [];
  const server = await createServer({
    config,
    clock,
    timers,
    random: () => 0,
    ...(options.resolver === undefined ? {} : { resolver: options.resolver }),
    logLevel: 'debug',
    logDestination: { write: (chunk: string) => void logs.push(chunk) },
    seed: async (store) => {
      // The JSON of each dashboard, validated as the store validates a read.
      for (const dashboard of options.dashboards) await store.dashboards.put(dashboardSchema.parse(dashboard));
    },
  });

  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await tick();
      await server.scheduler.settled();
      await server.coordinator.settled();
      await server.settings.settled();
    }
  };

  // A start that fails stops the server again (`stop()` runs only one time): its listener, the lock
  // of `dataDir` and its timers do not stay in the Playwright worker. The error has the log.
  let port: number;
  try {
    await server.start();
    await settle();
    const address = server.address();
    if (address === null) throw new Error('the server does not listen');
    port = address.port;
  } catch (error) {
    await server.stop().catch(() => undefined);
    throw new Error(`the fake clock server did not start. Server log:\n${logs.join('')}`, { cause: error });
  }

  return {
    server,
    origin: `http://127.0.0.1:${port}`,
    monotonicNow: () => fake.monotonicNow(),
    wallNow: () => clock.wallNow(),
    advance: async (ms) => {
      for (let done = 0; done < ms; done += SECOND) {
        timers.advance(Math.min(SECOND, ms - done));
        await settle();
      }
    },
    settle,
    logs: () => logs.join(''),
    stop: () => server.stop(),
  };
}
