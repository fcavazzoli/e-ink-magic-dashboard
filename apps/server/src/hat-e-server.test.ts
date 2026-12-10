import * as nodeFs from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SPECTRA6, packNibbles } from '@magicdashboard/display';
import type { HelperRequest, HelperResult, HelperRunner } from '@magicdashboard/display/adapters';
import type { Dashboard, DashboardId, DomainEvent } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { decode } from 'fast-png';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFakeClock } from './clock/fake-clock.js';
import { createFakeTimers, type FakeTimers } from './clock/fake-timers.js';
import type { ServerConfig } from './config/server-config.js';
import { SPI_LOCK_FILE } from './lock/spi-lock.js';
import { runServer, type StopSignal } from './run.js';
import { FRAME_FILE, createServer, type CreateServerOptions, type Server } from './server.js';
import { openJsonStore } from './store/json-store.js';

// Card 3.4: the server with the profile `hat-e` and the HAT (E) adapter of card 3.2, on the PC.
// The helper runner is a fake (no Python process, no panel): it records each run of the helper
// (its mode and the bytes on its standard input) and gives the exit codes of the helper.

const S = 1000;
const WALL = '2026-12-05T10:00:00.000Z';
const HOST = 'localhost:8080';
const ORIGIN = 'http://localhost:5173';

const widgets = [
  {
    widgetType: 'price',
    widgetVersion: 1,
    layout: { x: 40, y: 40, w: 480, h: 240, zIndex: 0 },
    config: { changeWindow: '24h' },
    bindings: { quote: { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'USD' } } },
  },
];

const board = (id: string): Dashboard =>
  ({
    schemaVersion: 1,
    id: id as DashboardId,
    name: id,
    canvas: { width: 800, height: 480, background: 'bg' },
    widgets: widgets.map((widget) => ({ ...widget, instanceId: `${id}-btc` })),
    updatedAt: WALL,
  }) as unknown as Dashboard;

let dataDir: string;
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-hat-e-'));
});
afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const configOf = (): ServerConfig => ({
  port: 0,
  bindHost: '127.0.0.1',
  allowedHosts: ['localhost'],
  dataDir,
  profile: 'hat-e',
  simulateHatE: false,
  python: '/usr/bin/python3',
  hatEFast: false,
  environment: 'development',
});

const seed = async (...dashboards: Dashboard[]) => {
  const { store } = await openJsonStore({ dataDir, widgets: registry });
  for (const dashboard of dashboards) await store.dashboards.put(dashboard);
};

const exit = (exitCode: number | null): HelperResult => ({ exitCode, signal: null, timedOut: false, stderr: '' });

/** The fake helper: `results` gives the exit code of each `present` run in order (default 0); `check` and `power-off` give 0. */
const fakeHelper = (presentResults: number[] = []) => {
  const runs: HelperRequest[] = [];
  /** The monotonic time of each run (the test sets `now` to its fake clock). */
  const times: number[] = [];
  const clock = { now: () => 0 };
  const run: HelperRunner = async (request) => {
    runs.push(request);
    times.push(clock.now());
    if (request.args[0] === 'present') return exit(presentResults.shift() ?? 0);
    return exit(0);
  };
  return {
    run,
    runs,
    clock,
    modes: () => runs.map((r) => r.args[0]),
    presents: () => runs.filter((r) => r.args[0] === 'present'),
    presentTimes: () => runs.flatMap((r, i) => (r.args[0] === 'present' ? [times[i]!] : [])),
  };
};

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

const flush = async (server: Server) => {
  for (let round = 0; round < 4; round += 1) {
    await tick();
    await server.scheduler.settled();
    await server.coordinator.settled();
    await server.settings.settled();
  }
};

/** Moves the fake monotonic time by `ms`, one second at a time. */
const advance = async (server: Server, timers: FakeTimers, ms: number) => {
  for (let done = 0; done < ms; done += S) {
    timers.advance(Math.min(S, ms - done));
    await flush(server);
  }
};

const harness = (helper: ReturnType<typeof fakeHelper>) => {
  const clock = createFakeClock({ wall: WALL, bootId: 'boot-hat-e' });
  const timers = createFakeTimers(clock);
  helper.clock.now = () => clock.monotonicNow();
  const chunks: string[] = [];
  const options: Omit<CreateServerOptions, 'config' | 'clock'> = {
    timers,
    random: () => 0,
    logLevel: 'debug',
    logDestination: { write: (chunk: string) => void chunks.push(chunk) },
    hatE: { run: helper.run, access: async () => undefined },
  };
  const logs = () =>
    chunks
      .join('')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { clock, timers, options, logs };
};

/** The panel codes of an RGB preview PNG: each pixel is the `measuredRgb` of one panel code. */
const codesOfPreview = (png: ReturnType<typeof decode>): Uint8Array => {
  const codeOf = new Map(SPECTRA6.map((entry) => [entry.measuredRgb.join(','), entry.index]));
  const indices = new Uint8Array(png.width * png.height);
  for (let p = 0; p < indices.length; p += 1) {
    const code = codeOf.get(`${png.data[p * png.channels]},${png.data[p * png.channels + 1]},${png.data[p * png.channels + 2]}`);
    if (code === undefined) throw new Error(`pixel ${p} is not a panel color`);
    indices[p] = code;
  }
  return indices;
};

describe('the server with the profile hat-e (card 3.4)', () => {
  it('the refresh sends the helper exactly the packed bytes of the hat-e preview of the active dashboard, then the panel sleeps; frame.png shows the same frame', async () => {
    await seed(board('a'));
    const helper = fakeHelper();
    const h = harness(helper);
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock });
    expect(server.device.profile.id).toBe('hat-e');
    await server.start();
    // The start-up check runs the helper once, in check mode (no frame, the panel is not touched).
    expect(helper.modes()).toEqual(['check']);

    await advance(server, h.timers, 15 * S);
    expect(helper.presents()).toHaveLength(1);
    const sent = helper.presents()[0]!.input!;
    expect(sent).toHaveLength(192_000);

    // The hat-e preview of the editor for the same dashboard, the same snapshots and the same minute.
    const preview = await server.api.inject({
      method: 'POST',
      url: '/api/dashboards/a/preview?profile=hat-e',
      headers: { host: HOST, origin: ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'a', canvas: { width: 800, height: 480, background: 'bg' }, widgets }),
    });
    expect(preview.statusCode).toBe(200);
    const previewCodes = codesOfPreview(decode(preview.rawPayload));
    expect(Buffer.from(sent).equals(Buffer.from(packNibbles({ kind: 'indexed', width: 800, height: 480, indices: previewCodes, palette: SPECTRA6 })))).toBe(true);

    // frame.png in dataDir is the preview of the frame on the panel.
    const frameCodes = codesOfPreview(decode(await nodeFs.readFile(join(dataDir, FRAME_FILE))));
    expect(Buffer.from(frameCodes).equals(Buffer.from(previewCodes))).toBe(true);

    // The helper cut PWR (exit 0), so the sleep of the coordinator needs no other run.
    const messages = h.logs().map((line) => line['msg']);
    expect(messages.indexOf('display asleep')).toBeGreaterThan(messages.indexOf('present done'));
    await server.stop();
    expect(helper.modes()).toEqual(['check', 'present']);
  });

  it('with hatEPartial: a full refresh first, then an edit of the dashboard refreshes one window; frame.png still shows the whole frame (ADR-0031 [PROPOSED])', async () => {
    await seed(board('a'));
    const helper = fakeHelper();
    const h = harness(helper);
    const server = await createServer({ ...h.options, config: { ...configOf(), hatEPartial: true }, clock: h.clock });
    expect(server.device.profile.capabilities.partial).not.toBe(false);
    await server.start();
    await advance(server, h.timers, 15 * S);
    expect(helper.modes()).toEqual(['check', 'present']);

    // Move the price tile 40 px to the right: the changed box is 520 × 240, less than half of the screen.
    const moved = { ...board('a'), widgets: board('a').widgets.map((widget) => ({ ...widget, layout: { ...widget.layout, x: 80 } })) };
    const response = await server.api.inject({
      method: 'PUT',
      url: '/api/dashboards/a',
      headers: { host: HOST, origin: ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify(moved),
    });
    expect(response.statusCode).toBe(200);
    // The policy of the windowed refresh: 90 s after the end of the last refresh.
    await advance(server, h.timers, 100 * S);
    expect(helper.modes()).toEqual(['check', 'present', 'present-window']);
    const window = helper.runs[2]!;
    const [x, y, w, height] = window.args[2]!.split(',').map(Number) as [number, number, number, number];
    expect(x % 4).toBe(0);
    expect(w % 4).toBe(0);
    expect(window.input).toHaveLength((w * height) / 2);
    // Inside the box of the old and the new tile (40..560 × 40..280): only the pixels that changed.
    expect(x).toBeGreaterThanOrEqual(40);
    expect(x + w).toBeLessThanOrEqual(560);
    expect(y).toBeGreaterThanOrEqual(40);
    expect(y + height).toBeLessThanOrEqual(280);

    // frame.png is the whole frame on the panel: the same as the hat-e preview of the moved dashboard.
    const preview = await server.api.inject({
      method: 'POST',
      url: '/api/dashboards/a/preview?profile=hat-e',
      headers: { host: HOST, origin: ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'a', canvas: moved.canvas, widgets: moved.widgets }),
    });
    const frameCodes = codesOfPreview(decode(await nodeFs.readFile(join(dataDir, FRAME_FILE))));
    const previewCodes = codesOfPreview(decode(preview.rawPayload));
    // Inside the window the panel has the new frame; outside it, nothing changed (the same background).
    expect(Buffer.from(frameCodes).equals(Buffer.from(previewCodes))).toBe(true);
    await server.stop();
  });

  it('the config gives the refresh mode to the helper: the driver default without hatEFast, --fast with hatEFast: true', async () => {
    for (const hatEFast of [false, true]) {
      await nodeFs.rm(dataDir, { recursive: true, force: true });
      await nodeFs.mkdir(dataDir);
      await seed(board('a'));
      const helper = fakeHelper();
      const h = harness(helper);
      const server = await createServer({ ...h.options, config: { ...configOf(), hatEFast }, clock: h.clock });
      await server.start();
      await advance(server, h.timers, 15 * S);
      expect(helper.presents().map((r) => r.args.includes('--fast'))).toEqual([hatEFast]);
      await server.stop();
    }
  });

  it('a failed present: the panel is still put to sleep (power-off), and the next present waits 180 s', async () => {
    await seed(board('a'));
    // Exit 4: the driver could not load, PWR unknown, so sleep() must run power-off.
    const helper = fakeHelper([4]);
    const h = harness(helper);
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock });
    const failed: DomainEvent[] = [];
    server.bus.subscribe('refresh.failed', (event) => void failed.push(event));
    await server.start();

    await advance(server, h.timers, 15 * S);
    expect(helper.modes()).toEqual(['check', 'present', 'power-off']);
    expect(failed).toEqual([{ type: 'refresh.failed', reason: 'present_failed' }]);
    // No PNG for a frame that is not on the panel.
    await expect(nodeFs.access(join(dataDir, FRAME_FILE))).rejects.toThrow();

    // A refresh request in the cooldown does not reach the panel: the retry comes 180 s after
    // the end of the failed present, not before (the fake present takes no time).
    await server.dispatch({ type: 'display.refresh' }, 'api');
    await advance(server, h.timers, 200 * S);
    const [first, second] = helper.presentTimes();
    expect(second).toBeDefined();
    expect(second! - first!).toBeGreaterThanOrEqual(180 * S);
    expect(second! - first!).toBeLessThan(182 * S);
    await server.stop();
  });

  it('a stop before the first present still cuts PWR: the passed start-up check does not count as a PWR cut', async () => {
    await seed(board('a'));
    const helper = fakeHelper();
    const h = harness(helper);
    const server = await createServer({ ...h.options, config: configOf(), clock: h.clock });
    await server.start();
    await server.stop();
    expect(helper.presents()).toEqual([]);
    expect(helper.modes()).toEqual(['check', 'power-off']);
  });

  it('a SIGTERM during a present (card 2.2): the process waits until the present ends and the panel sleeps, then exits 0', async () => {
    await seed(board('a'));
    // The present run stays in progress until the test ends it, as the 30 s refresh of the panel.
    const helper = fakeHelper();
    let endPresent: (() => void) | undefined;
    const run: HelperRunner = async (request) => {
      if (request.args[0] !== 'present') return helper.run(request);
      helper.runs.push(request);
      await new Promise<void>((resolve) => (endPresent = resolve));
      return exit(0);
    };
    const h = harness(helper);
    const handlers = new Map<StopSignal, () => void>();
    let exited: number | undefined;
    const exitCode = runServer({
      env: { MAGICDASHBOARD_DATA_DIR: dataDir, MAGICDASHBOARD_PROFILE: 'hat-e', MAGICDASHBOARD_PORT: String(await freePort()) },
      onSignal: (signal, handler) => void handlers.set(signal, handler),
      stderr: () => undefined,
      clock: () => h.clock,
      server: { ...h.options, hatE: { run, access: async () => undefined } },
    }).then((code) => (exited = code));
    const messages = () => h.logs().map((line) => line['msg']);
    for (let round = 0; round < 20_000 && !messages().includes('server started'); round += 1) await tick();
    for (let second = 0; second < 15 && endPresent === undefined; second += 1) {
      h.timers.advance(S);
      for (let round = 0; round < 50; round += 1) await tick();
    }
    expect(endPresent).toBeDefined();
    expect(messages()).toContain('present started');

    handlers.get('SIGTERM')?.();
    for (let round = 0; round < 200; round += 1) await tick();
    // The stop waits for the present: the process has not exited, and nothing cut the run.
    expect(exited).toBeUndefined();
    expect(messages()).not.toContain('server stopped');

    endPresent!();
    expect(await exitCode).toBe(0);
    const log = messages();
    expect(log.indexOf('present done')).toBeGreaterThan(log.indexOf('server stopping'));
    expect(log.indexOf('display asleep')).toBeGreaterThan(log.indexOf('present done'));
    expect(log.at(-1)).toBe('server stopped');
    // The helper cut PWR at the end of its present (exit 0): no other run was necessary.
    expect(helper.modes()).toEqual(['check', 'present']);
    await expect(nodeFs.access(join(dataDir, SPI_LOCK_FILE))).rejects.toThrow();
  });

  it('a device without SPI: the start-up stops with an error that names /dev/spidev0.0, nothing reaches the panel and the lock is released', async () => {
    const helper = fakeHelper();
    const stderr: string[] = [];
    const code = await runServer({
      env: { MAGICDASHBOARD_DATA_DIR: dataDir, MAGICDASHBOARD_PROFILE: 'hat-e', MAGICDASHBOARD_PORT: '1' },
      onSignal: () => undefined,
      stderr: (line) => void stderr.push(line),
      server: {
        logDestination: { write: () => undefined },
        hatE: {
          run: helper.run,
          access: async (path) => {
            if (path === '/dev/spidev0.0') throw Object.assign(new Error(`ENOENT: no such file or directory, access '${path}'`), { code: 'ENOENT' });
          },
        },
      },
    });
    expect(code).toBe(1);
    expect(stderr.join('\n')).toMatch(/The server did not start: HAT \(E\) adapter: missing \/dev\/spidev0\.0/);
    expect(helper.runs).toEqual([]);
    await expect(nodeFs.access(join(dataDir, SPI_LOCK_FILE))).rejects.toThrow();
  });
});
