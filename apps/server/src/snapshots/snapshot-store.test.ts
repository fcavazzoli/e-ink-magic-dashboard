import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { marketQuote, snapshotKey } from '@magicdashboard/capabilities';
import { defineWidget, slot, toSlotState, z, type AnyWidget, type WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Binding, CapabilityId, Dashboard, DomainEvent, ProviderId, SlotError, SnapshotKey, WidgetInstance } from '@magicdashboard/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEventBus, type SubscriberError } from '../bus/event-bus.js';
import { createFakeClock, type FakeClock } from '../clock/fake-clock.js';
import { createFakeTimers, type FakeTimers } from '../clock/fake-timers.js';
import { planKeys } from '../scheduler/plan.js';
import { STORE_FILES, openJsonStore } from '../store/json-store.js';
import { createSnapshotStore, dataHashOf, type RequestOutcome, type SnapshotStore } from './snapshot-store.js';

let dataDir: string;

beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-snapshots-'));
});

afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const widgets: WidgetRegistry = { get: () => undefined, list: () => [] };
const KEY = '{"capabilityId":"market.quote","query":{"symbol":"BTC"}}' as SnapshotKey;
const OTHER = '{"capabilityId":"market.quote","query":{"symbol":"ETH"}}' as SnapshotKey;
const MAX_AGE_MS = 60_000;
const binding: Binding = { providerId: 'coingecko' as ProviderId, query: { symbol: 'BTC' } };
const ctxAt = (now: Date | null) => ({ now, locale: 'en-US', timeZone: 'UTC' });

const quote = (price: number) => ({ symbol: 'BTC', price, currency: 'USD', change: {} });
const timeout: SlotError = { code: 'timeout', message: 'The provider did not answer in 10 s' };

const success = (seq: number, data: unknown, key = KEY): RequestOutcome => ({
  key,
  providerId: 'coingecko' as ProviderId,
  capabilityId: 'market.quote' as CapabilityId,
  seq,
  result: { ok: true, data },
});
const failure = (seq: number, error: SlotError = timeout, key = KEY): RequestOutcome => ({
  key,
  providerId: 'coingecko' as ProviderId,
  capabilityId: 'market.quote' as CapabilityId,
  seq,
  result: { ok: false, error },
});

type Device = {
  store: SnapshotStore;
  clock: FakeClock;
  timers: FakeTimers;
  events: DomainEvent[];
  subscriberErrors: SubscriberError[];
  /** Lets the bus deliver the events published until now. */
  flush: () => Promise<void>;
  publish: (event: DomainEvent) => void;
};

type StartOptions = {
  clock?: FakeClock;
  maxAgeMsOf?: (key: SnapshotKey) => number | undefined;
};

/** One start of the device: the JSON store on `dataDir`, a real bus, a fake clock and fake timers. */
const start = async (options: StartOptions = {}): Promise<Device> => {
  const { store: jsonStore } = await openJsonStore({ dataDir, widgets });
  const subscriberErrors: SubscriberError[] = [];
  const bus = createEventBus({ onSubscriberError: (report) => subscriberErrors.push(report) });
  const events: DomainEvent[] = [];
  bus.subscribe('snapshot.updated', (event) => void events.push(event));
  bus.subscribe('snapshot.stale', (event) => void events.push(event));
  const clock = options.clock ?? createFakeClock({ wall: '2026-12-05T10:00:00.000Z' });
  const timers = createFakeTimers(clock);
  const store = createSnapshotStore({
    repository: jsonStore.snapshots,
    bus,
    clock,
    timers,
    maxAgeMsOf: options.maxAgeMsOf ?? (() => MAX_AGE_MS),
  });
  // The bus delivers on `nextTick`, and an event published during a delivery on `setImmediate`.
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  return { store, clock, timers, events, subscriberErrors, flush, publish: (event) => bus.publish(event) };
};

const readSnapshotsFile = () => nodeFs.readFile(join(dataDir, STORE_FILES.snapshots), 'utf8');

/** Moves both clocks forward, as real time does. */
const elapse = (device: Device, ms: number) => {
  device.clock.advanceWall(ms);
  device.timers.advance(ms);
};

describe('snapshot store: what it saves', () => {
  it('saves the Snapshot of architecture §5 with dataHash = sha256 of the canonical JSON and observedAt = time of the request', async () => {
    const device = await start();
    await expect(device.store.record(success(1, quote(100)))).resolves.toEqual({ status: 'saved', written: true });

    expect(device.store.get(KEY)).toEqual({
      key: KEY,
      providerId: 'coingecko',
      capabilityId: 'market.quote',
      value: {
        data: quote(100),
        dataHash: dataHashOf({ change: {}, currency: 'USD', price: 100, symbol: 'BTC' }),
        observedAt: '2026-12-05T10:00:00.000Z',
        fetchedAt: '2026-12-05T10:00:00.000Z',
      },
      lastAttemptAt: '2026-12-05T10:00:00.000Z',
      lastError: null,
      seq: 1,
    });
    // The same data with the keys in another order has the same hash.
    expect(dataHashOf({ b: 1, a: [1, 2] })).toBe(dataHashOf({ a: [1, 2], b: 1 }));
    expect(dataHashOf({ b: 1, a: [1, 2] })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a success with the same data updates fetchedAt and lastAttemptAt and does not write the data again', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    const fileBefore = await readSnapshotsFile();

    device.clock.advanceWall(30_000);
    await expect(device.store.record(success(2, quote(100)))).resolves.toEqual({ status: 'saved', written: false });

    expect(await readSnapshotsFile()).toBe(fileBefore);
    expect(device.store.get(KEY)).toMatchObject({
      value: { fetchedAt: '2026-12-05T10:00:30.000Z', observedAt: '2026-12-05T10:00:30.000Z' },
      lastAttemptAt: '2026-12-05T10:00:30.000Z',
      seq: 2,
    });
  });

  it('a success with different data writes the file', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    await expect(device.store.record(success(2, quote(101)))).resolves.toEqual({ status: 'saved', written: true });
    expect(JSON.parse(await readSnapshotsFile()).snapshots[0].value.data).toEqual(quote(101));
  });

  it('a response with a seq lower than the saved one does not overwrite the newer snapshot', async () => {
    const device = await start();
    await device.store.record(success(5, quote(105)));
    await device.flush();
    device.events.length = 0;

    device.clock.advanceWall(1_000);
    await expect(device.store.record(success(4, quote(104)))).resolves.toEqual({ status: 'ignored' });
    await expect(device.store.record(failure(3))).resolves.toEqual({ status: 'ignored' });
    await device.flush();

    expect(device.store.get(KEY)).toMatchObject({ value: { data: quote(105), fetchedAt: '2026-12-05T10:00:00.000Z' }, lastError: null, seq: 5 });
    expect(device.events).toEqual([]);
    expect(JSON.parse(await readSnapshotsFile()).snapshots[0].value.data).toEqual(quote(105));
  });

  it('a failure keeps the value and saves lastError and lastAttemptAt: the slot shows stale with lastError', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    device.clock.advanceWall(10_000);

    await expect(device.store.record(failure(2))).resolves.toEqual({ status: 'saved', written: true });

    const snapshot = device.store.get(KEY);
    expect(snapshot).toMatchObject({
      value: { data: quote(100), fetchedAt: '2026-12-05T10:00:00.000Z' },
      lastAttemptAt: '2026-12-05T10:00:10.000Z',
      lastError: timeout,
    });
    expect(toSlotState(snapshot, binding, MAX_AGE_MS, ctxAt(device.clock.wallNow()))).toEqual({
      status: 'stale',
      value: quote(100),
      observedAt: '2026-12-05T10:00:00.000Z',
      lastError: timeout,
    });
    // The error is on disk too.
    expect(JSON.parse(await readSnapshotsFile()).snapshots[0]).toMatchObject({ lastError: timeout, value: { data: quote(100) } });
  });

  it.each(['not_supported', 'no_recent_data'] as const)('a failure with the code %s (card 2.8) is saved and comes back after a restart', async (code) => {
    const error: SlotError = { code, message: 'fixed text' };
    const first = await start();
    await first.store.record(success(1, quote(100)));
    await first.store.record(failure(2, error));
    first.store.stop();

    const second = await start();
    expect(second.store.get(KEY)).toMatchObject({ value: { data: quote(100) }, lastError: error });
  });

  it('a failure without a previous value shows the slot as error', async () => {
    const device = await start();
    await device.store.record(failure(1));
    expect(toSlotState(device.store.get(KEY), binding, MAX_AGE_MS, ctxAt(device.clock.wallNow()))).toEqual({ status: 'error', error: timeout });
  });

  it('after a restart the snapshots come back from the file, with seq 0', async () => {
    const first = await start();
    await first.store.record(success(7, quote(100)));
    await first.store.record(failure(8));
    first.store.stop();

    const second = await start();
    expect(second.store.get(KEY)).toMatchObject({ value: { data: quote(100) }, lastError: timeout, seq: 0 });
    expect(second.store.list()).toHaveLength(1);
  });
});

describe('snapshot store: snapshot.updated', () => {
  it('is published only when the hash changed', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    await device.store.record(success(2, quote(100)));
    await device.store.record(success(3, { currency: 'USD', change: {}, price: 100, symbol: 'BTC' }));
    await device.store.record(success(4, quote(101)));
    await device.flush();

    expect(device.events).toEqual([
      { type: 'snapshot.updated', key: KEY },
      { type: 'snapshot.updated', key: KEY },
    ]);
  });

  it('is not published for a failure', async () => {
    const device = await start();
    await device.store.record(failure(1));
    await device.store.record(failure(2, { code: 'network', message: 'Offline' }));
    await device.flush();
    expect(device.events.filter((event) => event.type === 'snapshot.updated')).toEqual([]);
  });

  it('is published when the same data comes back after a failure (stale with lastError → fresh)', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    await device.store.record(failure(2));
    await device.flush();
    device.events.length = 0;

    await device.store.record(success(3, quote(100)));
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.updated', key: KEY }]);
    expect(toSlotState(device.store.get(KEY), binding, MAX_AGE_MS, ctxAt(device.clock.wallNow()))).toMatchObject({ status: 'ok' });
  });

  it('is published when the same data comes back after the value became too old (stale by age → fresh)', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    elapse(device, MAX_AGE_MS + 1);
    await device.flush();
    device.events.length = 0;

    await device.store.record(success(2, quote(100)));
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.updated', key: KEY }]);
  });

  it('is published from memory also when the file write fails, and record rejects', async () => {
    const device = await start();
    // Without the data folder, the atomic write of the file fails.
    await nodeFs.rm(dataDir, { recursive: true, force: true });
    await expect(device.store.record(success(1, quote(100)))).rejects.toBeDefined();
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.updated', key: KEY }]);
    expect(device.store.get(KEY)?.value?.data).toEqual(quote(100));
  });
});

describe('snapshot store: snapshot.stale', () => {
  it('is published when the age is more than the smallest maxAgeMs of the key, one time', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    await device.flush();
    device.events.length = 0;

    elapse(device, MAX_AGE_MS);
    await device.flush();
    expect(device.events).toEqual([]);
    expect(toSlotState(device.store.get(KEY), binding, MAX_AGE_MS, ctxAt(device.clock.wallNow()))).toMatchObject({ status: 'ok' });

    elapse(device, 1);
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.stale', key: KEY }]);
    expect(toSlotState(device.store.get(KEY), binding, MAX_AGE_MS, ctxAt(device.clock.wallNow()))).toMatchObject({ status: 'stale' });

    elapse(device, 10 * MAX_AGE_MS);
    await device.flush();
    expect(device.events).toHaveLength(1);
  });

  it('uses the maxAgeMs of each key and has no timer for a key that no widget uses', async () => {
    const device = await start({ maxAgeMsOf: (key) => (key === KEY ? 120_000 : undefined) });
    await device.store.record(success(1, quote(100)));
    await device.store.record(success(1, quote(200), OTHER));
    await device.flush();
    device.events.length = 0;

    elapse(device, 120_000);
    await device.flush();
    expect(device.events).toEqual([]);
    elapse(device, 1);
    elapse(device, 3_600_000);
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.stale', key: KEY }]);
  });

  it('a success with the same data moves the stale time forward', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    elapse(device, 40_000);
    await device.store.record(success(2, quote(100)));
    await device.flush();

    elapse(device, 40_000); // 80 s after the first success, 40 s after the second
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.updated', key: KEY }]);

    elapse(device, 20_001);
    await device.flush();
    expect(device.events).toEqual([
      { type: 'snapshot.updated', key: KEY },
      { type: 'snapshot.stale', key: KEY },
    ]);
  });

  it('a wall-clock jump after the write does not make it earlier', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    await device.flush();
    device.events.length = 0;

    device.clock.advanceWall(3_600_000); // an NTP correction of one hour forward
    device.timers.advance(MAX_AGE_MS);
    await device.flush();
    expect(device.events).toEqual([]);

    device.timers.advance(1);
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.stale', key: KEY }]);
  });

  it('is never published with an unsynced clock, and is published after time.synced', async () => {
    let synced = false;
    const clock = createFakeClock({ wall: '1970-01-01T00:00:10.000Z', timeSync: { isSynced: () => synced } });
    const device = await start({ clock });
    await device.store.record(success(1, quote(100)));
    await device.flush();
    device.events.length = 0;

    elapse(device, 10 * MAX_AGE_MS);
    await device.flush();
    expect(device.events).toEqual([]);

    synced = true;
    device.publish({ type: 'time.synced' });
    await device.flush();
    device.timers.advance(0);
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.stale', key: KEY }]);
  });

  it('uses the smallest maxAgeMs of the widgets of the dashboards that use the key', async () => {
    const empty = () => ({ type: 'div', props: { style: { display: 'flex' } }, key: null });
    const widget = (id: string, maxAgeMs: number) =>
      defineWidget({
        id,
        version: 1,
        name: { es: id, en: id },
        data: { quote: slot(marketQuote) },
        config: z.object({}),
        size: { min: { w: 50, h: 50 }, default: { w: 100, h: 100 }, max: { w: 800, h: 480 } },
        freshness: { maxAgeMs },
        render: empty,
      }) as unknown as AnyWidget;
    const list = [widget('slow', 15 * 60_000), widget('fast', 60_000)];
    const registry: WidgetRegistry = { get: (type) => list.find((item) => item.id === type), list: () => list };
    const instance = (widgetType: string): WidgetInstance =>
      ({ instanceId: widgetType, widgetType, widgetVersion: 1, layout: { x: 0, y: 0, w: 100, h: 100, zIndex: 0 }, config: {}, bindings: { quote: binding } }) as unknown as WidgetInstance;
    const dashboard = {
      schemaVersion: 1,
      id: 'd1',
      name: 'Test',
      canvas: { width: 800, height: 480, background: 'bg' },
      widgets: [instance('slow'), instance('fast')],
      updatedAt: '2026-12-05T10:00:00.000Z',
    } as Dashboard;
    const { keys } = planKeys([dashboard], { registry, providers: { provides: () => true }, quotaOf: () => ({}), minIntervalMs: 180_000 });
    const key = snapshotKey(marketQuote, binding);
    const device = await start({ maxAgeMsOf: (k) => keys.get(k)?.maxAgeMs });
    await device.store.record(success(1, quote(100), key));
    await device.flush();
    device.events.length = 0;

    elapse(device, 60_000);
    await device.flush();
    expect(device.events).toEqual([]);
    elapse(device, 1);
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.stale', key }]);
  });

  it('a failure with an unsynced clock publishes snapshot.stale only after time.synced', async () => {
    let synced = false;
    const clock = createFakeClock({ wall: '1970-01-01T00:00:10.000Z', timeSync: { isSynced: () => synced } });
    const device = await start({ clock });
    await device.store.record(success(1, quote(100)));
    await device.store.record(failure(2));
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.updated', key: KEY }]);

    synced = true;
    device.publish({ type: 'time.synced' });
    await device.flush();
    device.timers.advance(10 * MAX_AGE_MS);
    await device.flush();
    expect(device.events).toEqual([
      { type: 'snapshot.updated', key: KEY },
      { type: 'snapshot.stale', key: KEY },
    ]);
  });

  it('a failure that makes a fresh value stale publishes snapshot.stale one time', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    await device.store.record(failure(2));
    await device.store.record(failure(3));
    elapse(device, 10 * MAX_AGE_MS);
    await device.flush();
    expect(device.events).toEqual([
      { type: 'snapshot.updated', key: KEY },
      { type: 'snapshot.stale', key: KEY },
    ]);
  });

  it('after a restart, converts the wall-clock age of a stored snapshot into a monotonic wait one time', async () => {
    const first = await start();
    await first.store.record(success(1, quote(100)));
    first.store.stop();

    // 50 s later the process starts again (a new monotonic time, the same wall-clock time).
    const clock = createFakeClock({ wall: '2026-12-05T10:00:50.000Z', monotonicMs: 1_000 });
    const second = await start({ clock });
    clock.advanceWall(-3_600_000); // a jump back after start-up does not make it later
    second.timers.advance(10_000);
    await second.flush();
    expect(second.events).toEqual([]);
    second.timers.advance(1);
    await second.flush();
    expect(second.events).toEqual([{ type: 'snapshot.stale', key: KEY }]);
  });

  it('a failure after the value became too old, before the stale timer ran, still publishes snapshot.stale', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    await device.flush();
    device.events.length = 0;

    // A long render blocks the event loop: the time passes, but the timer has not run yet.
    device.clock.advanceWall(MAX_AGE_MS + 5_000);
    device.clock.advanceMonotonic(MAX_AGE_MS + 5_000);
    await device.store.record(failure(2));
    device.timers.advance(10 * MAX_AGE_MS);
    await device.flush();

    expect(device.events).toEqual([{ type: 'snapshot.stale', key: KEY }]);
  });

  it('after a larger maxAgeMs makes a stale value fresh again, it becomes stale again at the new limit', async () => {
    let maxAgeMs = MAX_AGE_MS;
    const device = await start({ maxAgeMsOf: () => maxAgeMs });
    await device.store.record(success(1, quote(100)));
    elapse(device, MAX_AGE_MS + 1);
    await device.flush();
    device.events.length = 0;

    maxAgeMs = 15 * 60_000;
    device.store.rescheduleStaleTimers();
    expect(toSlotState(device.store.get(KEY), binding, maxAgeMs, ctxAt(device.clock.wallNow()))).toMatchObject({ status: 'ok' });

    elapse(device, maxAgeMs - MAX_AGE_MS - 1);
    await device.flush();
    expect(device.events).toEqual([]);
    elapse(device, 1);
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.stale', key: KEY }]);
  });

  it('isStale (card 2.14) says what toSlotState says: by age, after a failure, and fresh again after a larger maxAgeMs with no event', async () => {
    let maxAgeMs = MAX_AGE_MS;
    const device = await start({ maxAgeMsOf: () => maxAgeMs });
    expect(device.store.isStale(KEY)).toBe(false);
    await device.store.record(success(1, quote(100)));
    expect(device.store.isStale(KEY)).toBe(false);
    elapse(device, MAX_AGE_MS + 1);
    await device.flush();
    expect(device.store.isStale(KEY)).toBe(true);
    device.events.length = 0;
    // A replan with a larger maxAgeMs: fresh again, and no event tells it.
    maxAgeMs = 15 * 60_000;
    device.store.rescheduleStaleTimers();
    expect(device.events).toEqual([]);
    expect(device.store.isStale(KEY)).toBe(false);
    await device.store.record(failure(2));
    expect(device.store.isStale(KEY)).toBe(true);
  });

  it('after a larger maxAgeMs makes a stale value fresh again, a failure publishes snapshot.stale', async () => {
    let maxAgeMs = MAX_AGE_MS;
    const device = await start({ maxAgeMsOf: () => maxAgeMs });
    await device.store.record(success(1, quote(100)));
    elapse(device, MAX_AGE_MS + 1);
    await device.flush();
    device.events.length = 0;

    maxAgeMs = 15 * 60_000;
    device.store.rescheduleStaleTimers();
    await device.store.record(failure(2));
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.stale', key: KEY }]);
  });

  it('a success with an unsynced clock gets its true fetchedAt at time.synced: the store and the slot agree on the age', async () => {
    let synced = false;
    const clock = createFakeClock({ wall: '1970-01-01T00:00:10.000Z', timeSync: { isSynced: () => synced } });
    const device = await start({ clock });
    await device.store.record(success(1, quote(100)));
    elapse(device, 20_000);

    // NTP sets the true time.
    clock.setWall('2026-12-05T10:00:00.000Z');
    synced = true;
    device.publish({ type: 'time.synced' });
    await device.flush();
    device.events.length = 0;

    expect(device.store.get(KEY)).toMatchObject({
      value: { fetchedAt: '2026-12-05T09:59:40.000Z', observedAt: '2026-12-05T09:59:40.000Z' },
      lastAttemptAt: '2026-12-05T09:59:40.000Z',
    });
    expect(toSlotState(device.store.get(KEY), binding, MAX_AGE_MS, ctxAt(device.clock.wallNow()))).toMatchObject({ status: 'ok' });

    elapse(device, MAX_AGE_MS - 20_000);
    await device.flush();
    expect(device.events).toEqual([]);
    elapse(device, 1);
    await device.flush();
    expect(device.events).toEqual([{ type: 'snapshot.stale', key: KEY }]);
    expect(toSlotState(device.store.get(KEY), binding, MAX_AGE_MS, ctxAt(device.clock.wallNow()))).toMatchObject({ status: 'stale' });
  });

  it('after a restart, a stored snapshot with a lastError publishes no snapshot.stale, with a synced or an unsynced clock', async () => {
    const first = await start();
    await first.store.record(success(1, quote(100)));
    await first.store.record(failure(2));
    first.store.stop();

    const syncedBoot = await start({ clock: createFakeClock({ wall: '2026-12-05T10:01:00.000Z' }) });
    elapse(syncedBoot, 10 * MAX_AGE_MS);
    await syncedBoot.flush();
    syncedBoot.store.stop();

    let synced = false;
    const clock = createFakeClock({ wall: '1970-01-01T00:00:10.000Z', timeSync: { isSynced: () => synced } });
    const unsyncedBoot = await start({ clock });
    clock.setWall('2026-12-05T10:02:00.000Z');
    synced = true;
    unsyncedBoot.publish({ type: 'time.synced' });
    await unsyncedBoot.flush();
    elapse(unsyncedBoot, 10 * MAX_AGE_MS);
    await unsyncedBoot.flush();

    expect(syncedBoot.events).toEqual([]);
    expect(unsyncedBoot.events).toEqual([]);
  });

  it('a response recorded after stop() is saved, but publishes no event and sets no timer', async () => {
    const device = await start();
    device.store.stop();
    await device.store.record(success(1, quote(100)));
    await device.store.record(failure(2));
    await device.flush();

    expect(device.store.get(KEY)).toMatchObject({ value: { data: quote(100) }, lastError: timeout });
    expect(device.events).toEqual([]);
    expect(device.timers.pending()).toBe(0);
  });

  it('stop() cancels the timers', async () => {
    const device = await start();
    await device.store.record(success(1, quote(100)));
    await device.flush();
    device.events.length = 0;
    device.store.stop();
    elapse(device, 10 * MAX_AGE_MS);
    await device.flush();
    expect(device.events).toEqual([]);
    expect(device.timers.pending()).toBe(0);
  });
});
