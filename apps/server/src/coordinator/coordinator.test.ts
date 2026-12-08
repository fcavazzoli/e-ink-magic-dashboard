import { createHash } from 'node:crypto';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { marketQuote, snapshotKey } from '@magicdashboard/capabilities';
import type { ProviderCatalog } from '@magicdashboard/core';
import type { DisplayAdapter } from '@magicdashboard/display';
import type { Timers } from '@magicdashboard/sdk/provider';
import { fileDevice } from '@magicdashboard/display/adapters';
import { loadFonts, type RendererFont } from '@magicdashboard/renderer';
import { resvgRasterize } from '@magicdashboard/renderer/resvg';
import { defineWidget, slot, z, type AnyWidget, type Assets, type WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Binding, Dashboard, DisplayFailure, Frame, DashboardId, DomainEvent, PresentRequest, ProviderId, Snapshot, SnapshotKey, ThemeToken, WidgetInstance } from '@magicdashboard/types';
import { decode } from 'fast-png';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createEventBus, type EventBus } from '../bus/event-bus.js';
import { createFakeClock, type FakeClock } from '../clock/fake-clock.js';
import { createFakeTimers, type FakeTimers } from '../clock/fake-timers.js';
import { createLogger } from '../logger/logger.js';
import { openJsonStore } from '../store/json-store.js';
import type { DeviceSettings, Store } from '../store/repositories.js';
import { COORDINATOR_FAILURE_REASONS, createCoordinator } from './coordinator.js';

const S = 1000;
const WALL = '2026-12-05T10:00:00.000Z';
const SECRET = 'tok-s3cr3t-coordinator-7d1e';

// A test widget that fills its box with `positive` when the price is 100 or more, else `negative`:
// the PNG shows which snapshot the render used.
const swatch = defineWidget({
  id: 'swatch',
  version: 1,
  name: { es: 'swatch', en: 'swatch' },
  data: { quote: slot(marketQuote) },
  config: z.object({}),
  size: { min: { w: 10, h: 10 }, default: { w: 100, h: 100 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 24 * 3_600_000 },
  render: ({ data, size, theme }) => ({
    type: 'div',
    props: { style: { display: 'flex', width: size.w, height: size.h, backgroundColor: theme.colors[data.quote.value.price >= 100 ? 'positive' : 'negative'] } },
    key: null,
  }),
}) as unknown as AnyWidget;
const registry: WidgetRegistry = { get: (type) => (type === 'swatch' ? swatch : undefined), list: () => [swatch] };
const providers: ProviderCatalog = { provides: (providerId) => providerId === 'coingecko' };
const noAssets: Assets = {
  resolve: () => null,
  local: (file) => {
    throw new Error(`no local file ${file}`);
  },
};

const binding: Binding = { providerId: 'coingecko' as ProviderId, query: { symbol: 'BTC' } };
const BTC: SnapshotKey = snapshotKey(marketQuote, binding);

const board = (id: string, background: ThemeToken, withSwatch: boolean): Dashboard => ({
  schemaVersion: 1,
  id: id as DashboardId,
  name: id,
  canvas: { width: 800, height: 480, background },
  widgets: withSwatch
    ? [
        {
          instanceId: 'w1',
          widgetType: 'swatch',
          widgetVersion: 1,
          layout: { x: 0, y: 0, w: 100, h: 100, zIndex: 0 },
          config: {},
          bindings: { quote: binding },
        } as unknown as WidgetInstance,
      ]
    : [],
  updatedAt: WALL,
});

const rgbOf = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
const COLORS = { bg: rgbOf('#ffffff'), accent: rgbOf('#0969da'), positive: rgbOf('#1a7f37'), negative: rgbOf('#cf222e') };

let fonts: readonly RendererFont[];
let dataDir: string;
beforeAll(async () => {
  fonts = await loadFonts();
});
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-coordinator-'));
});
afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

type Call = { op: 'initialize' | 'present' | 'sleep' | 'dispose'; atMono: number };

type HarnessOptions = {
  clock?: FakeClock;
  store?: Store;
  simulateHatE?: boolean;
  active?: string | null;
  dashboards?: Dashboard[];
  /** Replaces `present()` of the file adapter; `real` writes the PNG. */
  present?: (request: PresentRequest, real: (request: PresentRequest) => Promise<void>) => Promise<void>;
  /** The `present` above waits for the test: a flush stops waiting when a present starts. */
  holdsPresent?: boolean;
  /** Replaces `toPalette` of the file profile (a test profile). */
  toPalette?: (frame: Frame) => Frame;
  /** Replaces the provider catalog. */
  providers?: ProviderCatalog;
  /** Replaces the render id generator (default: `render-1`, `render-2`, ...). */
  newRenderId?: () => string;
  /** The first `timers.after()` throws. */
  failFirstTimer?: boolean;
  /** The `failureOf` of the device (card 2.14). */
  failureOf?: (error: unknown) => DisplayFailure;
};

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const harness = async (options: HarnessOptions = {}) => {
  const clock = options.clock ?? createFakeClock({ wall: WALL, bootId: 'boot-1' });
  const timers: FakeTimers = createFakeTimers(clock);
  let timerFailures = options.failFirstTimer === true ? 1 : 0;
  const coordinatorTimers: Timers = {
    after: (ms, callback) => {
      if (timerFailures-- > 0) throw new Error('no timer');
      return timers.after(ms, callback);
    },
  };
  const bus: EventBus = createEventBus({
    onSubscriberError: ({ error }) => {
      throw error;
    },
  });
  const events: DomainEvent[] = [];
  for (const type of ['refresh.scheduled', 'refresh.completed', 'refresh.failed'] as const) bus.subscribe(type, (event) => void events.push(event));
  /** `render.finished`, `present.finished` and the `refresh.*` results, in the order of the bus (card 2.14). */
  const measured: DomainEvent[] = [];
  for (const type of ['render.finished', 'present.finished', 'refresh.completed', 'refresh.failed'] as const) bus.subscribe(type, (event) => void measured.push(event));
  const chunks: string[] = [];
  const logger = createLogger({ clock, level: 'trace', destination: { write: (chunk: string) => void chunks.push(chunk) } });
  const logLines = () =>
    chunks
      .join('')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

  const store = options.store ?? (await openJsonStore({ dataDir, widgets: registry })).store;
  for (const dashboard of options.dashboards ?? [board('a', 'bg', true), board('b', 'accent', false)]) await store.dashboards.put(dashboard);
  const settings: DeviceSettings = {
    activeDashboardId: (options.active === undefined ? 'a' : options.active) as DashboardId | null,
    dashboardOrder: store.dashboards.list().map((dashboard) => dashboard.id),
    locale: 'en-US',
    timeZone: 'UTC',
  };
  const snapshots = new Map<SnapshotKey, Snapshot>();
  const setPrice = (price: number) =>
    snapshots.set(BTC, {
      key: BTC,
      providerId: 'coingecko' as ProviderId,
      capabilityId: marketQuote.id,
      value: { data: { symbol: 'BTC', price, currency: 'USD', change: {} }, dataHash: `h${price}`, observedAt: WALL, fetchedAt: WALL },
      lastAttemptAt: WALL,
      lastError: null,
      seq: 1,
    });

  const pngPath = join(dataDir, 'frame.png');
  const device = fileDevice({ path: pngPath, simulateHatE: options.simulateHatE ?? false });
  const calls: Call[] = [];
  let presentEntered: () => void = () => undefined;
  const entered = new Promise<void>((resolve) => {
    presentEntered = resolve;
  });
  const real = device.adapter;
  const adapter: DisplayAdapter = {
    initialize: async () => {
      calls.push({ op: 'initialize', atMono: clock.monotonicNow() });
      await real.initialize();
    },
    present: async (request) => {
      calls.push({ op: 'present', atMono: clock.monotonicNow() });
      presentEntered();
      await (options.present ?? ((req, write) => write(req)))(request, (req) => real.present(req));
    },
    sleep: async () => {
      calls.push({ op: 'sleep', atMono: clock.monotonicNow() });
      await real.sleep();
    },
    dispose: async () => {
      calls.push({ op: 'dispose', atMono: clock.monotonicNow() });
      await real.dispose();
    },
  };

  let renderIds = 0;
  const coordinator = createCoordinator({
    device: {
      profile: options.toPalette === undefined ? device.profile : { ...device.profile, toPalette: options.toPalette },
      adapter,
      ...(options.failureOf === undefined ? {} : { failureOf: options.failureOf }),
    },
    clock,
    timers: coordinatorTimers,
    bus,
    logger,
    lastRefresh: store.lastRefresh,
    dashboards: store.dashboards,
    settings: { get: () => settings },
    snapshots: { list: () => [...snapshots.values()] },
    registry,
    providers: options.providers ?? providers,
    fonts,
    rasterize: resvgRasterize,
    assetsFor: () => noAssets,
    newRenderId: options.newRenderId ?? (() => `render-${++renderIds}`),
  });

  /** Lets the bus events and the effects (real renders and file writes) end. */
  const flush = async () => {
    for (let round = 0; round < 3; round += 1) {
      await tick();
      await (options.holdsPresent === true ? Promise.race([coordinator.settled(), entered]) : coordinator.settled());
    }
  };
  /** Moves the monotonic time by `ms`, `stepMs` at a time, with a flush after each step. */
  const run = async (ms: number, stepMs = S) => {
    for (let done = 0; done < ms; done += stepMs) {
      timers.advance(Math.min(stepMs, ms - done));
      await flush();
    }
  };
  const publish = async (event: DomainEvent) => {
    bus.publish(event);
    await flush();
  };
  const presents = () => calls.filter((call) => call.op === 'present').map((call) => call.atMono);
  const png = async () => {
    const image = decode(await nodeFs.readFile(pngPath));
    const pixel = (x: number, y: number) => [...image.data.slice((y * 800 + x) * 3, (y * 800 + x) * 3 + 3)];
    return { data: image.data as Uint8Array, pixel };
  };

  return { clock, timers, bus, events, measured, logLines, store, settings, setPrice, coordinator, calls, presents, run, flush, publish, png };
};

const scheduled = (events: DomainEvent[]) => events.filter((event) => event.type === 'refresh.scheduled');

describe('refresh coordinator executor', () => {
  it('boots with the active dashboard, renders its PNG at the end of the coalescing window and saves the last refresh', async () => {
    const h = await harness();
    h.setPrice(150);
    await h.coordinator.start();
    await h.flush();
    // `refresh.scheduled` with the wall-clock time of the refresh: 10 s after the boot.
    expect(scheduled(h.events)).toEqual([{ type: 'refresh.scheduled', at: '2026-12-05T10:00:10.000Z' }]);

    await h.run(9 * S);
    expect(h.presents()).toEqual([]);
    await h.run(1 * S);
    expect(h.presents()).toEqual([10 * S]);
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'present', 'sleep']);

    const { data, pixel } = await h.png();
    expect(pixel(50, 50)).toEqual(COLORS.positive);
    expect(pixel(400, 300)).toEqual(COLORS.bg);
    // The hash is the sha256 of the bytes of the final frame.
    const frameHash = createHash('sha256').update(data).digest('hex');
    expect(h.events).toContainEqual({ type: 'refresh.completed', frameHash });
    expect(h.store.lastRefresh.get()).toEqual({ bootId: 'boot-1', endMono: 10 * S });
    expect(h.coordinator.state()).toEqual({ name: 'IDLE' });
    expect(h.coordinator.lastPresentedFrame()?.pixels).toEqual(data);
  });

  it('renders with the snapshots at the time of the render: an update in the coalescing window shows in the PNG', async () => {
    const h = await harness();
    h.setPrice(50);
    await h.coordinator.start();
    await h.run(5 * S);
    h.setPrice(150);
    await h.publish({ type: 'snapshot.updated', key: BTC });
    await h.run(5 * S);
    expect(h.presents()).toEqual([10 * S]);
    expect((await h.png()).pixel(50, 50)).toEqual(COLORS.positive);
  });

  it('publishes refresh.scheduled with null when TimeSync says that the clock is not synced', async () => {
    const clock = createFakeClock({ wall: WALL, bootId: 'boot-1', timeSync: { isSynced: () => false } });
    const h = await harness({ clock });
    await h.coordinator.start();
    await h.flush();
    expect(scheduled(h.events)).toEqual([{ type: 'refresh.scheduled', at: null }]);
    await h.run(10 * S);
    expect(h.presents()).toEqual([10 * S]);
  });

  it('continues the cooldown after a restart of the process with the same boot id', async () => {
    const clock = createFakeClock({ wall: WALL, bootId: 'boot-1' });
    const first = await harness({ clock, simulateHatE: true });
    await first.coordinator.start();
    await first.run(10 * S);
    expect(first.presents()).toEqual([10 * S]);
    await first.coordinator.stop();
    clock.advanceMonotonic(60 * S);

    // A new process: the store is opened again from the same folder.
    const { store } = await openJsonStore({ dataDir, widgets: registry });
    const second = await harness({ clock, store, simulateHatE: true });
    await second.coordinator.start();
    await second.flush();
    // The fake wall clock did not move: the refresh is 120 s after it (190 s − 70 s of uptime).
    expect(scheduled(second.events)).toEqual([{ type: 'refresh.scheduled', at: '2026-12-05T10:02:00.000Z' }]);
    await second.run(119 * S);
    expect(second.presents()).toEqual([]);
    await second.run(1 * S);
    expect(second.presents()).toEqual([190 * S]);
  });

  it('after a reboot (a different boot id), waits until the uptime is 180 s', async () => {
    const clock = createFakeClock({ wall: WALL, bootId: 'boot-1' });
    const first = await harness({ clock, simulateHatE: true });
    await first.coordinator.start();
    await first.run(10 * S);
    await first.coordinator.stop();
    clock.reboot('boot-2');
    clock.advanceMonotonic(20 * S);

    const { store } = await openJsonStore({ dataDir, widgets: registry });
    const second = await harness({ clock, store, simulateHatE: true });
    await second.coordinator.start();
    await second.run(159 * S, 10 * S);
    expect(second.presents()).toEqual([]);
    await second.run(1 * S);
    expect(second.presents()).toEqual([180 * S]);
    expect(store.lastRefresh.get()).toEqual({ bootId: 'boot-2', endMono: 180 * S });
  });

  it('keeps 180 s between the refreshes of the simulated panel, also for manual requests', async () => {
    const h = await harness({ simulateHatE: true });
    await h.coordinator.start();
    for (let second = 0; second < 600; second += 30) {
      await h.publish({ type: 'refresh.requested', force: true });
      await h.run(30 * S, 10 * S);
    }
    const presents = h.presents();
    expect(presents.length).toBeGreaterThanOrEqual(3);
    for (let index = 1; index < presents.length; index += 1) expect((presents[index] as number) - (presents[index - 1] as number)).toBeGreaterThanOrEqual(180 * S);
    // Each present is followed by a sleep.
    const ops = h.calls.map((call) => call.op).filter((op) => op === 'present' || op === 'sleep');
    expect(ops.join(',')).toBe(Array.from({ length: presents.length }, () => 'present,sleep').join(','));
  });

  it('turns dashboard.activated and dashboard.changed/deleted of the active dashboard into a new PNG of the new dashboard', async () => {
    const h = await harness();
    h.setPrice(150);
    await h.coordinator.start();
    await h.run(10 * S);
    expect((await h.png()).pixel(400, 300)).toEqual(COLORS.bg);

    // The handler of `dashboard.activate` saves the setting, then publishes the event.
    h.settings.activeDashboardId = 'b' as DashboardId;
    await h.publish({ type: 'dashboard.activated', id: 'b' as DashboardId });
    await h.run(10 * S);
    expect(h.presents()).toEqual([10 * S, 20 * S]);
    expect((await h.png()).pixel(400, 300)).toEqual(COLORS.accent);

    // A change of a dashboard that is not active does nothing.
    await h.store.dashboards.put(board('a', 'negative', true));
    await h.publish({ type: 'dashboard.changed', id: 'a' as DashboardId });
    await h.run(20 * S);
    expect(h.presents()).toEqual([10 * S, 20 * S]);

    // A change of the active dashboard: the next PNG has its new content.
    await h.store.dashboards.put(board('b', 'positive', false));
    await h.publish({ type: 'dashboard.changed', id: 'b' as DashboardId });
    await h.run(10 * S);
    expect(h.presents()).toEqual([10 * S, 20 * S, 50 * S]);
    expect((await h.png()).pixel(400, 300)).toEqual(COLORS.positive);

    // The deletion of the active dashboard: no dashboard, no render.
    await h.store.dashboards.delete('b' as DashboardId);
    await h.publish({ type: 'dashboard.deleted', id: 'b' as DashboardId });
    await h.run(30 * S);
    expect(h.presents()).toEqual([10 * S, 20 * S, 50 * S]);
    expect(h.coordinator.state()).toEqual({ name: 'IDLE' });
  });

  it('a snapshot.updated of a key of the active dashboard refreshes the panel, at boot and after active.updated', async () => {
    const h = await harness();
    h.setPrice(150);
    await h.coordinator.start();
    await h.run(10 * S);
    expect(h.coordinator.state()).toEqual({ name: 'IDLE' });

    // The keys of `boot`.
    h.setPrice(50);
    await h.publish({ type: 'snapshot.updated', key: BTC });
    await h.run(10 * S);
    expect(h.presents()).toEqual([10 * S, 20 * S]);
    expect((await h.png()).pixel(50, 50)).toEqual(COLORS.negative);

    // The keys of `active.updated`: `b` has no keys, `a` has BTC again.
    h.settings.activeDashboardId = 'b' as DashboardId;
    await h.publish({ type: 'dashboard.activated', id: 'b' as DashboardId });
    await h.run(10 * S);
    await h.publish({ type: 'snapshot.updated', key: BTC });
    await h.run(20 * S);
    expect(h.presents()).toEqual([10 * S, 20 * S, 30 * S]);
    h.settings.activeDashboardId = 'a' as DashboardId;
    await h.publish({ type: 'dashboard.activated', id: 'a' as DashboardId });
    await h.run(10 * S);
    expect(h.presents()).toEqual([10 * S, 20 * S, 30 * S, 60 * S]);
    h.setPrice(150);
    await h.publish({ type: 'snapshot.updated', key: BTC });
    await h.run(10 * S);
    expect(h.presents()).toEqual([10 * S, 20 * S, 30 * S, 60 * S, 70 * S]);
    expect((await h.png()).pixel(50, 50)).toEqual(COLORS.positive);
  });

  it('applies toPalette of the profile before the hash and the encode', async () => {
    const invert = (frame: Frame): Frame => ({ ...frame, pixels: frame.pixels.map((value) => 255 - value) });
    const h = await harness({ toPalette: invert });
    h.setPrice(150);
    await h.coordinator.start();
    await h.run(10 * S);
    const { data, pixel } = await h.png();
    expect(pixel(400, 300)).toEqual(COLORS.bg.map((value) => 255 - value));
    expect(pixel(50, 50)).toEqual(COLORS.positive.map((value) => 255 - value));
    expect(h.events).toContainEqual({ type: 'refresh.completed', frameHash: createHash('sha256').update(data).digest('hex') });
  });

  it('a write of last-refresh.json that fails is logged and does not stop the refreshes or the stop', async () => {
    const { store } = await openJsonStore({ dataDir, widgets: registry });
    const failing: Store = { ...store, lastRefresh: { get: () => null, set: () => Promise.reject(new Error('disk full')) } };
    const h = await harness({ store: failing });
    await h.coordinator.start();
    await h.run(10 * S);
    await h.publish({ type: 'refresh.requested', force: true });
    await h.run(1 * S);
    expect(h.presents()).toEqual([10 * S, 11 * S]);
    expect(h.logLines().filter((line) => line['msg'] === 'last refresh not saved').map((line) => line['renderId'])).toEqual(['render-1', 'render-2']);
    await h.coordinator.stop();
    expect(h.coordinator.state()).toEqual({ name: 'STOPPED' });
  });

  it('a snapshot of a key of a widget on the pasteboard, not on the panel, does not refresh the panel (ADR-0026)', async () => {
    const parked = board('a', 'bg', true);
    const widget = parked.widgets[0]!;
    const dashboards = [{ ...parked, widgets: [{ ...widget, layout: { ...widget.layout, x: 820 } }] }, board('b', 'accent', false)];
    const h = await harness({ dashboards });
    await h.coordinator.start();
    await h.run(10 * S);
    h.setPrice(150);
    await h.publish({ type: 'snapshot.updated', key: BTC });
    await h.run(30 * S);
    expect(h.presents()).toEqual([10 * S]);
  });

  it('a snapshot of a key of a different dashboard does not refresh the panel', async () => {
    const h = await harness({ active: 'b' });
    await h.coordinator.start();
    await h.run(10 * S);
    h.setPrice(150);
    await h.publish({ type: 'snapshot.updated', key: BTC });
    await h.run(30 * S);
    expect(h.presents()).toEqual([10 * S]);
  });

  it('SIGTERM during present() waits for the result, then calls sleep() and dispose() and stops', async () => {
    let release: () => void = () => undefined;
    const h = await harness({
      holdsPresent: true,
      present: (request, write) =>
        new Promise<void>((resolve, reject) => {
          release = () => void write(request).then(resolve, reject);
        }),
    });
    await h.coordinator.start();
    await h.run(10 * S);
    expect(h.coordinator.state().name).toBe('PRESENTING');

    let stopped = false;
    const stopping = h.coordinator.stop().then(() => {
      stopped = true;
    });
    await h.flush();
    await tick();
    expect(stopped).toBe(false);
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'present']);

    release();
    await stopping;
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'present', 'sleep', 'dispose']);
    expect(h.coordinator.state()).toEqual({ name: 'STOPPED' });
    expect(h.store.lastRefresh.get()).toEqual({ bootId: 'boot-1', endMono: 10 * S });
    // After the stop, nothing touches the display.
    await h.publish({ type: 'refresh.requested', force: true });
    await h.run(30 * S);
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'present', 'sleep', 'dispose']);
  });

  it('SIGTERM during a present() that fails still ends with sleep() and dispose()', async () => {
    let fail: () => void = () => undefined;
    const h = await harness({
      holdsPresent: true,
      present: () =>
        new Promise<void>((_resolve, reject) => {
          fail = () => reject(new Error(`BUSY timeout, token=${SECRET}`));
        }),
    });
    await h.coordinator.start();
    await h.run(10 * S);
    const stopping = h.coordinator.stop();
    await h.flush();
    fail();
    await stopping;
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'present', 'sleep', 'dispose']);
    expect(h.events).toContainEqual({ type: 'refresh.failed', reason: COORDINATOR_FAILURE_REASONS.present });
  });

  it('SIGTERM in IDLE calls sleep() and dispose(); a second stop() gives the same result', async () => {
    const h = await harness();
    await h.coordinator.start();
    await h.run(10 * S);
    await Promise.all([h.coordinator.stop(), h.coordinator.stop()]);
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'present', 'sleep', 'sleep', 'dispose']);
    expect(h.coordinator.state()).toEqual({ name: 'STOPPED' });
  });

  it('a failed present() still ends in sleep(), uses the cooldown, and the bus gets only a fixed reason', async () => {
    let failures = 1;
    const h = await harness({
      simulateHatE: true,
      present: async (request, write) => {
        if (failures-- > 0) throw new Error(`write failed, token=${SECRET}`);
        await write(request);
      },
    });
    await h.coordinator.start();
    await h.run(10 * S);
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'present', 'sleep']);
    expect(h.events).toContainEqual({ type: 'refresh.failed', reason: COORDINATOR_FAILURE_REASONS.present });
    expect(JSON.stringify(h.events)).not.toContain(SECRET);
    expect(JSON.stringify(h.logLines())).not.toContain(SECRET);

    // The retry: backoff 180 s from the failed present.
    await h.run(179 * S, 10 * S);
    expect(h.presents()).toEqual([10 * S]);
    await h.run(1 * S);
    expect(h.presents()).toEqual([10 * S, 190 * S]);
  });

  it('a render that fails gives render.failed with a fixed reason and no present', async () => {
    const h = await harness();
    await h.coordinator.start();
    // The dashboard goes away from the store before the render, with no event yet.
    await h.store.dashboards.delete('a' as DashboardId);
    await h.run(10 * S);
    expect(h.presents()).toEqual([]);
    expect(h.events).toContainEqual({ type: 'refresh.failed', reason: COORDINATOR_FAILURE_REASONS.render });
    expect(h.coordinator.state()).toEqual({ name: 'RECOVERING' });
  });

  it('each log line of a render, its present and its sleep has the render id', async () => {
    const h = await harness();
    h.setPrice(150);
    await h.coordinator.start();
    await h.run(10 * S);
    await h.publish({ type: 'refresh.requested', force: true });
    await h.run(1 * S);
    const jobLines = h.logLines().filter((line) => /^(render|present|display)/.test(String(line['msg'])));
    expect(jobLines.map((line) => [line['msg'], line['renderId']])).toEqual([
      ['render started', 'render-1'],
      ['render done', 'render-1'],
      ['present started', 'render-1'],
      ['present done', 'render-1'],
      ['display asleep', 'render-1'],
      ['render started', 'render-2'],
      ['render done', 'render-2'],
      ['present started', 'render-2'],
      ['present done', 'render-2'],
      ['display asleep', 'render-2'],
    ]);
  });

  it('a start() whose initialize() fails rejects and never touches the display', async () => {
    const h = await harness({ dashboards: [] });
    const { coordinator } = h;
    // Make the folder of the PNG a file, so `mkdir` fails.
    await nodeFs.rm(dataDir, { recursive: true, force: true });
    await nodeFs.writeFile(dataDir, 'not a folder');
    await expect(coordinator.start()).rejects.toThrow();
    await coordinator.stop();
    expect(h.calls.map((call) => call.op)).toEqual(['initialize']);
    await nodeFs.rm(dataDir, { force: true });
    await nodeFs.mkdir(dataDir);
  });
  it('a start() whose start-up state cannot be read rejects and releases the display', async () => {
    const { store } = await openJsonStore({ dataDir, widgets: registry });
    const broken: Store = {
      ...store,
      lastRefresh: {
        get: () => {
          throw new Error('last-refresh.json cannot be read');
        },
        set: store.lastRefresh.set,
      },
    };
    const h = await harness({ store: broken });
    await expect(h.coordinator.start()).rejects.toThrow('last-refresh.json cannot be read');
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'dispose']);
    expect(h.logLines().map((line) => line['msg'])).not.toContain('display initialize failed: the coordinator does not start');
    await h.coordinator.stop();
    await h.publish({ type: 'refresh.requested', force: true });
    await h.run(30 * S);
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'dispose']);
  });

  it('a stop() before start() makes start() reject without a touch of the display', async () => {
    const h = await harness();
    await h.coordinator.stop();
    await expect(h.coordinator.start()).rejects.toThrow();
    await h.run(30 * S);
    expect(h.calls).toEqual([]);
  });

  it('a widget whose bindings cannot be read does not stop the start or the activation of its dashboard', async () => {
    let throwing = true;
    const catalog: ProviderCatalog = {
      provides: (providerId) => {
        if (throwing) throw new Error('capability transform failed');
        return providerId === 'coingecko';
      },
    };
    const h = await harness({ providers: catalog, active: 'c', dashboards: [board('a', 'bg', true), board('c', 'negative', true)] });
    h.setPrice(150);
    // The keys of `c` cannot be read at the start: the start does not fail.
    await h.coordinator.start();
    throwing = false;
    await h.run(10 * S);
    expect(h.presents()).toEqual([10 * S]);
    expect((await h.png()).pixel(400, 300)).toEqual(COLORS.negative);

    // The keys of `a` cannot be read at its activation: the next PNG is still of `a`.
    throwing = true;
    h.settings.activeDashboardId = 'a' as DashboardId;
    await h.publish({ type: 'dashboard.activated', id: 'a' as DashboardId });
    throwing = false;
    await h.run(10 * S);
    expect(h.presents()).toEqual([10 * S, 20 * S]);
    expect((await h.png()).pixel(400, 300)).toEqual(COLORS.bg);
    expect((await h.png()).pixel(50, 50)).toEqual(COLORS.positive);
  });

  it('a render id generator that throws gives render.failed, and the coordinator still retries and stops', async () => {
    let failures = 1;
    let ids = 0;
    const h = await harness({
      newRenderId: () => {
        if (failures-- > 0) throw new Error('no random bytes');
        return `render-${++ids}`;
      },
    });
    await h.coordinator.start();
    await h.run(10 * S);
    expect(h.events).toContainEqual({ type: 'refresh.failed', reason: COORDINATOR_FAILURE_REASONS.render });
    expect(h.coordinator.state()).toEqual({ name: 'RECOVERING' });
    await h.run(180 * S, 10 * S);
    expect(h.presents()).toEqual([190 * S]);
    await h.coordinator.stop();
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'present', 'sleep', 'sleep', 'dispose']);
  });

  it('an effect that throws does not skip the other effects of its transition, and stop() still ends', async () => {
    const h = await harness({ failFirstTimer: true });
    await h.coordinator.start();
    await h.flush();
    // The timer of `boot` failed; its `announceSchedule` still ran.
    expect(scheduled(h.events)).toEqual([{ type: 'refresh.scheduled', at: '2026-12-05T10:00:10.000Z' }]);
    await h.coordinator.stop();
    expect(h.calls.map((call) => call.op)).toEqual(['initialize', 'sleep', 'dispose']);
    expect(h.coordinator.state()).toEqual({ name: 'STOPPED' });
  });

  it('after a skipped equal frame, the lines of a shutdown sleep have no render id', async () => {
    const h = await harness();
    h.setPrice(150);
    await h.coordinator.start();
    await h.run(10 * S);
    // The same data: the frame is equal, there is no present.
    await h.publish({ type: 'snapshot.updated', key: BTC });
    await h.run(10 * S);
    expect(h.presents()).toEqual([10 * S]);
    await h.coordinator.stop();
    const asleep = h.logLines().filter((line) => line['msg'] === 'display asleep');
    expect(asleep.map((line) => line['renderId'])).toEqual(['render-1', undefined]);
  });

  it('a failed present() clears the last presented frame', async () => {
    let failures = 0;
    const h = await harness({
      present: async (request, write) => {
        if (failures-- > 0) throw new Error('write failed');
        await write(request);
      },
    });
    h.setPrice(150);
    await h.coordinator.start();
    await h.run(10 * S);
    expect(h.coordinator.lastPresentedFrame()).not.toBeNull();
    failures = 1;
    await h.publish({ type: 'refresh.requested', force: true });
    await h.run(1 * S);
    expect(h.presents()).toEqual([10 * S, 11 * S]);
    expect(h.coordinator.lastPresentedFrame()).toBeNull();
  });

  it('publishes the monotonic duration of each render and present before its refresh result (card 2.14)', async () => {
    const h = await harness({
      present: async (request, write) => {
        // The panel takes 25 s (the HAT (E) helper takes about this time).
        h.clock.advanceMonotonic(25 * S);
        await write(request);
      },
    });
    h.setPrice(150);
    await h.coordinator.start();
    await h.run(10 * S);
    expect(h.measured.map((event) => event.type)).toEqual(['render.finished', 'present.finished', 'refresh.completed']);
    expect(h.measured[0]).toMatchObject({ type: 'render.finished', ok: true });
    expect(h.measured[1]).toEqual({ type: 'present.finished', ok: true, durationMs: 25 * S, failure: null });
  });

  it('a failed present gives the kind and the code of failureOf of the device, never the text of the error (card 2.14)', async () => {
    let failures = 1;
    const h = await harness({
      present: async (request, write) => {
        if (failures-- > 0) throw new Error(`BUSY timeout, token=${SECRET}`);
        await write(request);
      },
      failureOf: (error) => ({ kind: error instanceof Error && error.message.startsWith('BUSY') ? 'busy' : 'other', code: 'timeout' }),
    });
    h.setPrice(150);
    await h.coordinator.start();
    await h.run(10 * S);
    expect(h.measured).toContainEqual({ type: 'present.finished', ok: false, durationMs: 0, failure: { kind: 'busy', code: 'timeout' } });
    expect(JSON.stringify(h.measured)).not.toContain(SECRET);
  });

  it('a failureOf that throws gives other/unknown (card 2.14)', async () => {
    const h = await harness({
      present: async () => {
        throw new Error('write failed');
      },
      failureOf: () => {
        throw new Error('classifier failed');
      },
    });
    h.setPrice(150);
    await h.coordinator.start();
    await h.run(10 * S);
    expect(h.measured).toContainEqual({ type: 'present.finished', ok: false, durationMs: 0, failure: { kind: 'other', code: 'unknown' } });
  });

  it('a failed render gives render.finished with ok false before refresh.failed (card 2.14)', async () => {
    const broken = await harness();
    await broken.coordinator.start();
    await broken.store.dashboards.delete('a' as DashboardId);
    await broken.run(10 * S);
    expect(broken.measured.map((event) => event.type)).toEqual(['render.finished', 'refresh.failed']);
    expect(broken.measured[0]).toMatchObject({ type: 'render.finished', ok: false });
  });
});
