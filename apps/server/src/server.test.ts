import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer as createNetServer } from 'node:net';
import { join } from 'node:path';

import { registry } from '@magicdashboard/widgets';
import type { Dashboard, DashboardId, DomainEvent } from '@magicdashboard/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ButtonEvent, ButtonInput } from './buttons/button-input.js';
import { createFakeClock, type FakeClock } from './clock/fake-clock.js';
import { createFakeTimers, type FakeTimers } from './clock/fake-timers.js';
import type { ServerConfig } from './config/server-config.js';
import { SPI_LOCK_FILE } from './lock/spi-lock.js';
import { runServer, type StopSignal } from './run.js';
import { FRAME_FILE, createServer, type CreateServerOptions, type Server } from './server.js';
import { SYSTEM_PROVIDER_ID } from './providers/system-provider.js';
import { STORE_FILES, openJsonStore } from './store/json-store.js';
import { STATUS_DASHBOARD_ID } from './system/status-screen.js';
import { StoreError } from './store/store-error.js';

const S = 1000;
const WALL = '2026-12-05T10:00:00.000Z';

const board = (id: string): Dashboard => ({
  schemaVersion: 1,
  id: id as DashboardId,
  name: id,
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [
    {
      instanceId: `${id}-btc`,
      widgetType: 'price',
      widgetVersion: 1,
      layout: { x: 40, y: 40, w: 480, h: 240, zIndex: 0 },
      config: { changeWindow: '24h' },
      bindings: { quote: { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'USD' } } },
    },
  ],
  updatedAt: WALL,
} as unknown as Dashboard);

let dataDir: string;
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-root-'));
});
afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const configOf = (overrides: Partial<ServerConfig> = {}): ServerConfig => ({
  port: 0, // the system picks a free port: start() listens (card 1.25)
  bindHost: '127.0.0.1',
  allowedHosts: ['localhost'],
  dataDir,
  profile: 'file',
  simulateHatE: false,
  environment: 'development',
  ...overrides,
});

/** Saves dashboards in the store before the server opens it (the settings have no active dashboard). */
const seed = async (...dashboards: Dashboard[]) => {
  const { store } = await openJsonStore({ dataDir, widgets: registry });
  for (const dashboard of dashboards) await store.dashboards.put(dashboard);
};

/** A local TCP port that is free now: `runServer` reads the port from the environment (1..65535), so 0 is not possible there. */
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createNetServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => (typeof address === 'object' && address !== null ? resolve(address.port) : reject(new Error('no port'))));
    });
  });

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

type Harness = {
  clock: FakeClock;
  timers: FakeTimers;
  logs: () => Record<string, unknown>[];
  options: Omit<CreateServerOptions, 'config' | 'clock'>;
};

const harness = (): Harness => {
  const clock = createFakeClock({ wall: WALL, bootId: 'boot-test-1' });
  const timers = createFakeTimers(clock);
  const chunks: string[] = [];
  return {
    clock,
    timers,
    logs: () =>
      chunks
        .join('')
        .split('\n')
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    options: { timers, random: () => 0, logLevel: 'debug', logDestination: { write: (chunk: string) => void chunks.push(chunk) } },
  };
};

/** Lets the bus, the requests, the renders and the file writes end. */
const flush = async (server: Server) => {
  for (let round = 0; round < 4; round += 1) {
    await tick();
    await server.scheduler.settled();
    await server.coordinator.settled();
    await server.settings.settled();
  }
};

/** Moves the fake monotonic time by `ms`, one second at a time. */
const run = async (server: Server, timers: FakeTimers, ms: number) => {
  for (let done = 0; done < ms; done += S) {
    timers.advance(Math.min(S, ms - done));
    await flush(server);
  }
};

const exists = (path: string) =>
  nodeFs.access(path).then(
    () => true,
    () => false,
  );

describe('createServer', () => {
  it('starts with a fake clock, activates the first dashboard when none is active, and writes the PNG with the mock data', async () => {
    await seed(board('a'), board('b'));
    const h = harness();
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock });
    const events: DomainEvent['type'][] = [];
    for (const type of ['snapshot.updated', 'refresh.completed'] as const) server.bus.subscribe(type, (event) => void events.push(event.type));

    await server.start();
    await flush(server);
    expect(server.settings.get().activeDashboardId).toBe('a');

    // The scheduler requests the mock provider at once (jitter 0); the first refresh comes after
    // the coalescing window of the coordinator (10 s), with the mock data.
    await run(server, h.timers, 15 * S);
    expect(events).toEqual(['snapshot.updated', 'refresh.completed']);
    expect(server.snapshots.list().map((snapshot) => snapshot.value === null)).toEqual([false]);
    expect((await nodeFs.stat(join(dataDir, FRAME_FILE))).size).toBeGreaterThan(0);

    const startLine = h.logs().find((line) => line['msg'] === 'server starting');
    expect(startLine?.['bootId']).toBe('boot-test-1');
    await server.stop();
  });

  it('the seed runs after the store opens and before the settings read the dashboards', async () => {
    const h = harness();
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock, seed: (store) => store.dashboards.put(board('seeded')) });
    await server.start();
    await flush(server);
    expect(server.settings.get()).toMatchObject({ activeDashboardId: 'seeded', dashboardOrder: ['seeded'] });
    await server.stop();
  });

  it('does not change the active dashboard at start-up when one is active', async () => {
    await seed(board('a'), board('b'));
    const { store } = await openJsonStore({ dataDir, widgets: registry });
    await store.deviceSettings.set({ activeDashboardId: 'b' as DashboardId, dashboardOrder: ['a', 'b'] as DashboardId[], locale: 'en-US', timeZone: 'UTC' });
    const h = harness();
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock });
    await server.start();
    await flush(server);
    expect(server.settings.get().activeDashboardId).toBe('b');
    await server.stop();
  });

  it('stops before it serves when a migration fails: the files stay equal, no frame, the lock is free', async () => {
    await seed(board('a'));
    const before = await nodeFs.readFile(join(dataDir, STORE_FILES.dashboards));
    const h = harness();
    const failing = { current: 2, migrations: { 2: () => { throw new Error('migration 2 broke'); } } };

    await expect(createServer({ ...h.options, config: configOf(), clock: h.clock, storeFormat: failing })).rejects.toBeInstanceOf(StoreError);
    expect(Buffer.compare(await nodeFs.readFile(join(dataDir, STORE_FILES.dashboards)), before)).toBe(0);
    expect(await exists(join(dataDir, FRAME_FILE))).toBe(false);
    expect(await exists(join(dataDir, SPI_LOCK_FILE))).toBe(false);
    expect(h.logs().some((line) => line['msg'] === 'start-up failed: the server does not start')).toBe(true);
  });

  it('a second server on the same data folder does not get the lock while the first one runs', async () => {
    const h = harness();
    const first = await createServer({ ...h.options, config: configOf(), clock: h.clock });
    const other = harness();
    // The pid of the second process differs; the holder (this test process) is alive.
    const filesBefore = (await nodeFs.readdir(dataDir)).sort();
    let seeded = false;
    const seedOnce = async () => {
      seeded = true;
    };
    await expect(createServer({ ...other.options, config: configOf(), clock: other.clock, lock: { pid: 2 }, seed: seedOnce })).rejects.toThrow(/holds the display lock/);
    // The second server does not open the store: no seed, no new file.
    expect(seeded).toBe(false);
    expect((await nodeFs.readdir(dataDir)).sort()).toEqual(filesBefore);
    await first.stop();
    const again = await createServer({ ...other.options, config: configOf(), clock: other.clock, lock: { pid: 2 } });
    await again.stop();
  });

  it('a button event emits its command through the dispatcher', async () => {
    await seed(board('a'), board('b'));
    let press: (event: ButtonEvent) => void = () => undefined;
    const buttons: ButtonInput = { start: (onEvent) => void (press = onEvent), stop: () => undefined };
    const h = harness();
    const server = await createServer({
      ...h.options,
      config: configOf(),
      clock: h.clock,
      buttons,
      buttonCommand: (event) => (event.kind === 'short' ? { type: 'dashboard.next' } : null),
    });
    await server.start();
    await flush(server);
    press({ button: 'b1', kind: 'short' });
    await flush(server);
    expect(server.settings.get().activeDashboardId).toBe('b');
    press({ button: 'b1', kind: 'long' });
    await flush(server);
    expect(server.settings.get().activeDashboardId).toBe('b');
    await server.stop();
  });

  it('buttons that cannot start do not stop the server: it starts, warns and refreshes the display', async () => {
    await seed(board('a'));
    const buttons: ButtonInput = {
      start: () => {
        throw new Error('gpiomon is missing');
      },
      stop: () => undefined,
    };
    const h = harness();
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock, buttons });
    await server.start();
    const messages = h.logs().map((line) => line['msg']);
    expect(messages).toContain('the buttons cannot start: the server runs without buttons');
    expect(messages).toContain('server started');
    await run(server, h.timers, 15 * S);
    expect(await exists(join(dataDir, FRAME_FILE))).toBe(true);
    await server.stop();
    expect(await exists(join(dataDir, SPI_LOCK_FILE))).toBe(false);
  });

  it('a stop step that fails does not skip the others: the display sleeps, the lock is released, and stop() rejects', async () => {
    await seed(board('a'));
    const buttons: ButtonInput = {
      start: () => undefined,
      stop: () => {
        throw new Error('the button process does not stop');
      },
    };
    const h = harness();
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock, buttons });
    await server.start();
    await run(server, h.timers, 15 * S);

    await expect(server.stop()).rejects.toThrow('the button process does not stop');
    const messages = h.logs().map((line) => line['msg']);
    expect(messages).toContain('display asleep');
    expect(messages).toContain('coordinator stopped');
    expect(messages.at(-1)).toBe('server stopped with errors');
    expect(await exists(join(dataDir, SPI_LOCK_FILE))).toBe(false);
    // A second server can start on the same data folder.
    const again = await createServer({ ...h.options, config: configOf(), clock: h.clock });
    await again.stop();
  });

  it('with simulateHatE, a forced refresh 60 s after a refresh waits for the 180 s cooldown', async () => {
    await seed(board('a'));
    const h = harness();
    const server = await createServer({ ...h.options, config: configOf({ simulateHatE: true }), clock: h.clock });
    const completed: number[] = [];
    server.bus.subscribe('refresh.completed', () => void completed.push(h.clock.monotonicNow()));
    await server.start();
    await run(server, h.timers, 15 * S);
    expect(completed).toHaveLength(1);
    const firstAt = completed[0] as number;

    await run(server, h.timers, 60 * S);
    await server.dispatch({ type: 'display.refresh' }, 'api');
    await run(server, h.timers, 90 * S);
    expect(completed).toHaveLength(1);
    await run(server, h.timers, 60 * S);
    expect(completed).toHaveLength(2);
    expect((completed[1] as number) - firstAt).toBeGreaterThanOrEqual(180 * S);
    await server.stop();
  });
});

describe('device.showStatus and the system provider (card 1.26)', () => {
  /** The dashboard id of each render, in order. */
  const rendered = (h: Harness) => h.logs().filter((line) => line['msg'] === 'render started').map((line) => line['dashboardId']);
  const systemSnapshot = (server: Server) => server.snapshots.list().find((snapshot) => snapshot.providerId === SYSTEM_PROVIDER_ID);
  const host = { hostname: () => 'magicdashboard', networkInterfaces: () => ({}) };

  it('shows the temporary status dashboard with device.info, and goes back to the previous one at the next refresh request', async () => {
    await seed(board('a'));
    const h = harness();
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock, version: '9.9.9', systemHost: host });
    await server.start();
    await run(server, h.timers, 15 * S);
    expect(rendered(h)).toEqual(['a']);

    // Through the API, as the editor sends it.
    const command = await server.api.inject({
      method: 'POST',
      url: '/api/commands',
      headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json' },
      payload: JSON.stringify({ type: 'device.showStatus' }),
    });
    expect(command.statusCode).toBeLessThan(300);
    await run(server, h.timers, 15 * S);
    expect(rendered(h)).toEqual(['a', STATUS_DASHBOARD_ID]);
    expect(systemSnapshot(server)?.value?.data).toEqual({
      hostname: 'magicdashboard',
      ips: [],
      adminUrl: 'http://localhost:0/',
      version: '9.9.9',
      network: { online: true },
      clock: { synced: true },
    });

    // Not saved and not in the API: the settings keep `a` as the active dashboard.
    const response = await server.api.inject({ method: 'GET', url: '/api/dashboards', headers: { host: 'localhost' } });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ dashboards: { id: string }[]; activeDashboardId: string }>();
    expect(body.dashboards.map((dashboard) => dashboard.id)).toEqual(['a']);
    expect(body.activeDashboardId).toBe('a');
    expect(server.settings.get().activeDashboardId).toBe('a');
    expect(server.store.dashboards.get(STATUS_DASHBOARD_ID)).toBeUndefined();
    for (const file of await nodeFs.readdir(dataDir)) {
      if (file.endsWith('.json')) expect(await nodeFs.readFile(join(dataDir, file), 'utf8')).not.toContain(STATUS_DASHBOARD_ID);
    }

    // The next refresh request draws the previous dashboard (one render, not one more status frame).
    expect(await server.dispatch({ type: 'display.refresh' }, 'api')).toEqual({ ok: true });
    await run(server, h.timers, 15 * S);
    expect(rendered(h)).toEqual(['a', STATUS_DASHBOARD_ID, 'a']);
    await server.stop();
  });

  it('goes back to the previous dashboard after 10 min with no refresh request', async () => {
    await seed(board('a'));
    const h = harness();
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock, systemHost: host });
    await server.start();
    await run(server, h.timers, 15 * S);
    await server.dispatch({ type: 'device.showStatus' }, 'api');
    await run(server, h.timers, 9 * 60 * S);
    expect(rendered(h).at(-1)).toBe(STATUS_DASHBOARD_ID);
    await run(server, h.timers, 75 * S);
    expect(rendered(h).at(-1)).toBe('a');
    expect(server.statusScreen.activeId()).toBeNull();
    await server.stop();
  });

  it('with no dashboard (first boot), it shows the status, and a refresh leaves no active dashboard, the settings unchanged and no error', async () => {
    const h = harness();
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock, systemHost: host });
    await server.start();
    await flush(server);
    const settingsBefore = server.settings.get();
    await server.dispatch({ type: 'device.showStatus' }, 'api');
    await run(server, h.timers, 15 * S);
    expect(rendered(h)).toEqual([STATUS_DASHBOARD_ID]);

    await server.dispatch({ type: 'display.refresh' }, 'api');
    await run(server, h.timers, 15 * S);
    expect(rendered(h)).toEqual([STATUS_DASHBOARD_ID]);
    expect(server.statusScreen.activeId()).toBeNull();
    expect(server.coordinator.state().name).toBe('IDLE');
    expect(server.settings.get()).toEqual(settingsBefore);
    expect(h.logs().filter((line) => typeof line['level'] === 'number' && (line['level'] as number) >= 40)).toEqual([]);
    await server.stop();
  });

  it('requests device.info again at once when the network changes, so the status shows the new state', async () => {
    await seed(board('a'));
    const h = harness();
    const state = { online: true };
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock, network: { isOnline: () => state.online }, systemHost: host });
    await server.start();
    await server.dispatch({ type: 'device.showStatus' }, 'api');
    await run(server, h.timers, 15 * S);
    expect(systemSnapshot(server)?.value?.data).toMatchObject({ network: { online: true } });

    state.online = false;
    server.bus.publish({ type: 'network.changed', online: false });
    // The bus delivers the event on the next tick; the request is at once after it (no jitter).
    await flush(server);
    await run(server, h.timers, S);
    expect(systemSnapshot(server)?.value?.data).toMatchObject({ network: { online: false } });
    await server.stop();
  });

  it('offline and with an unsynced clock, the system provider still runs and its data shows both', async () => {
    await seed(board('a'));
    const h = harness();
    const clock = createFakeClock({ wall: WALL, bootId: 'boot-test-1', timeSync: { isSynced: () => false } });
    const timers = createFakeTimers(clock);
    const server = await createServer({
      ...h.options,
      timers,
      config: configOf(),
      clock,
      network: { isOnline: () => false },
      systemHost: host,
    });
    await server.start();
    await server.dispatch({ type: 'device.showStatus' }, 'api');
    await run(server, timers, 15 * S);
    expect(systemSnapshot(server)?.value?.data).toMatchObject({ network: { online: false }, clock: { synced: false } });
    expect(rendered(h).at(-1)).toBe(STATUS_DASHBOARD_ID);
    // The mock provider of `a` needs the network: no request offline.
    expect(server.snapshots.list().map((snapshot) => snapshot.providerId)).toEqual([SYSTEM_PROVIDER_ID]);
    await server.stop();
  });
});

describe('runServer', () => {
  /** A signal source that the test fires. */
  const signals = () => {
    const handlers = new Map<StopSignal, () => void>();
    return { onSignal: (signal: StopSignal, handler: () => void) => void handlers.set(signal, handler), fire: (signal: StopSignal) => handlers.get(signal)?.() };
  };

  it('SIGTERM with the file profile ends with the display asleep, then the coordinator stopped and the lock released', async () => {
    await seed(board('a'));
    const h = harness();
    const source = signals();
    const stderr: string[] = [];
    const exit = runServer({
      env: { MAGICDASHBOARD_DATA_DIR: dataDir, MAGICDASHBOARD_PORT: String(await freePort()) },
      onSignal: source.onSignal,
      stderr: (line) => void stderr.push(line),
      clock: () => h.clock,
      server: h.options,
    });
    // Wait until the server started and drew its first frame.
    for (let round = 0; round < 20_000 && !h.logs().some((line) => line['msg'] === 'server started'); round += 1) await tick();
    expect(h.logs().find((line) => line['msg'] === 'server started')?.['bootId']).toBe('boot-test-1');
    for (let second = 0; second < 15; second += 1) {
      h.timers.advance(S);
      await tick();
    }
    for (let round = 0; round < 20_000 && !(await exists(join(dataDir, FRAME_FILE))); round += 1) await tick();
    expect(await exists(join(dataDir, FRAME_FILE))).toBe(true);
    expect(await exists(join(dataDir, SPI_LOCK_FILE))).toBe(true);

    source.fire('SIGTERM');
    expect(await exit).toBe(0);
    const messages = h.logs().map((line) => line['msg']);
    const asleep = messages.lastIndexOf('display asleep');
    expect(asleep).toBeGreaterThan(-1);
    expect(asleep).toBeLessThan(messages.indexOf('coordinator stopped'));
    expect(messages.at(-1)).toBe('server stopped');
    expect(await exists(join(dataDir, SPI_LOCK_FILE))).toBe(false);
    expect(stderr).toEqual([]);
  });

  it('a SIGTERM during createServer (the migration) does not start the server: exit 0, no frame, the lock is released', async () => {
    await seed(board('a'));
    const h = harness();
    const source = signals();
    const exit = await runServer({
      env: { MAGICDASHBOARD_DATA_DIR: dataDir, MAGICDASHBOARD_PORT: String(await freePort()) },
      onSignal: source.onSignal,
      stderr: () => undefined,
      clock: () => h.clock,
      server: {
        ...h.options,
        seed: async () => {
          source.fire('SIGTERM');
        },
      },
    });
    expect(exit).toBe(0);
    const messages = h.logs().map((line) => line['msg']);
    expect(messages).not.toContain('server started');
    expect(messages.at(-1)).toBe('server stopped');
    expect(await exists(join(dataDir, FRAME_FILE))).toBe(false);
    expect(await exists(join(dataDir, SPI_LOCK_FILE))).toBe(false);
  });

  it('a stop that fails gives exit code 1 with a message, and the lock is still released', async () => {
    await seed(board('a'));
    const h = harness();
    const source = signals();
    const stderr: string[] = [];
    const buttons: ButtonInput = {
      start: () => undefined,
      stop: () => {
        throw new Error('the button process does not stop');
      },
    };
    const exit = runServer({
      env: { MAGICDASHBOARD_DATA_DIR: dataDir, MAGICDASHBOARD_PORT: String(await freePort()) },
      onSignal: source.onSignal,
      stderr: (line) => void stderr.push(line),
      clock: () => h.clock,
      server: { ...h.options, buttons },
    });
    for (let round = 0; round < 20_000 && !h.logs().some((line) => line['msg'] === 'server started'); round += 1) await tick();
    source.fire('SIGTERM');
    expect(await exit).toBe(1);
    expect(stderr.join('\n')).toMatch(/did not stop cleanly: the button process does not stop/);
    expect(await exists(join(dataDir, SPI_LOCK_FILE))).toBe(false);
  });

  it('an invalid config fails at start-up with a message that names the field, and touches nothing', async () => {
    const stderr: string[] = [];
    const exit = await runServer({
      env: { MAGICDASHBOARD_DATA_DIR: dataDir, MAGICDASHBOARD_PORT: '99999' },
      onSignal: () => undefined,
      stderr: (line) => void stderr.push(line),
      clock: () => createFakeClock(),
    });
    expect(exit).toBe(1);
    expect(stderr.join('\n')).toMatch(/"port" \(from MAGICDASHBOARD_PORT\)/);
    expect(await nodeFs.readdir(dataDir)).toEqual([]);
  });

  it('a failed migration gives exit code 1 and a clear message, without serving', async () => {
    await seed(board('a'));
    const h = harness();
    const stderr: string[] = [];
    const exit = await runServer({
      env: { MAGICDASHBOARD_DATA_DIR: dataDir, MAGICDASHBOARD_PORT: String(await freePort()) },
      onSignal: () => undefined,
      stderr: (line) => void stderr.push(line),
      clock: () => h.clock,
      server: { ...h.options, storeFormat: { current: 2, migrations: { 2: () => { throw new Error('migration 2 broke'); } } } },
    });
    expect(exit).toBe(1);
    expect(stderr.join('\n')).toMatch(/^The server did not start: Store file .*meta\.json/);
    expect(h.logs().some((line) => line['msg'] === 'server started')).toBe(false);
    expect(await exists(join(dataDir, FRAME_FILE))).toBe(false);
  });
});
