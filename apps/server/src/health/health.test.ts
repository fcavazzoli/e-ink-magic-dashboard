import type { CapabilityId, ProviderId, Snapshot, SnapshotKey } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { createEventBus } from '../bus/event-bus.js';
import { createFakeClock } from '../clock/fake-clock.js';
import { createHealthCollector, healthReport, type HealthSources } from './health.js';

const S = 1000;
const WALL = '2026-12-05T10:00:00.000Z';
const SECRET = 'tok-s3cr3t-health-41c9';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const snapshot = (key: string, state: 'loading' | 'ok' | 'failed-with-value' | 'error'): Snapshot => ({
  key: key as SnapshotKey,
  providerId: 'coinbase' as ProviderId,
  capabilityId: 'market.quote' as CapabilityId,
  value: state === 'ok' || state === 'failed-with-value' ? { data: { price: 1 }, dataHash: 'h', observedAt: WALL, fetchedAt: WALL } : null,
  lastAttemptAt: state === 'loading' ? null : WALL,
  lastError: state === 'failed-with-value' || state === 'error' ? { code: 'auth', message: `401 with token=${SECRET}` } : null,
  seq: 1,
});

const setup = () => {
  const clock = createFakeClock({ wall: WALL, bootId: 'boot-health' });
  const bus = createEventBus({
    onSubscriberError: ({ error }) => {
      throw error;
    },
  });
  const collector = createHealthCollector({ bus, clock });
  let online = true;
  const sources = (overrides: Partial<HealthSources> = {}): HealthSources => ({
    process: 'ok',
    startedAtMono: 0,
    clock,
    network: { isOnline: () => online },
    snapshots: [],
    // As the snapshot store: a key with a `lastError` is stale.
    isStale: (key) => overrides.snapshots?.find((snapshot) => snapshot.key === key)?.lastError != null,
    isPlanned: () => true,
    coordinatorState: 'IDLE',
    collector,
    ...overrides,
  });
  return {
    clock,
    bus,
    collector,
    sources,
    setOnline: (value: boolean) => {
      online = value;
    },
  };
};

describe('health per area (card 2.14)', () => {
  it('gives a separate status for the server, the network, the providers and the display', () => {
    const h = setup();
    h.clock.advanceMonotonic(90 * S);
    const report = healthReport(h.sources());
    expect(report.status).toBe('ok');
    expect(report.areas).toEqual({
      server: { status: 'ok', uptimeMs: 90 * S },
      network: { status: 'ok', online: true },
      providers: { status: 'ok', slots: 0, ok: 0, stale: 0, error: 0, loading: 0 },
      display: { status: 'ok', state: 'IDLE', lastRefresh: null },
    });
  });

  it('an offline network is down in its own area and does not change the status of the process', () => {
    const h = setup();
    h.setOnline(false);
    const report = healthReport(h.sources());
    expect(report.status).toBe('ok');
    expect(report.areas.network).toEqual({ status: 'down', online: false });
  });

  it('gives the last update of each slot and only the error code, never the error text', async () => {
    const h = setup();
    const snapshots = [snapshot('b', 'ok'), snapshot('a', 'failed-with-value'), snapshot('c', 'error'), snapshot('d', 'loading')];
    const report = healthReport(h.sources({ snapshots }));
    expect(report.slots).toEqual([
      { key: 'a', providerId: 'coinbase', capabilityId: 'market.quote', status: 'stale', lastUpdateAt: WALL, lastAttemptAt: WALL, errorCode: 'auth' },
      { key: 'b', providerId: 'coinbase', capabilityId: 'market.quote', status: 'ok', lastUpdateAt: WALL, lastAttemptAt: WALL, errorCode: null },
      { key: 'c', providerId: 'coinbase', capabilityId: 'market.quote', status: 'error', lastUpdateAt: null, lastAttemptAt: WALL, errorCode: 'auth' },
      { key: 'd', providerId: 'coinbase', capabilityId: 'market.quote', status: 'loading', lastUpdateAt: null, lastAttemptAt: null, errorCode: null },
    ]);
    expect(report.areas.providers).toEqual({ status: 'degraded', slots: 4, ok: 1, stale: 1, error: 1, loading: 1 });
    expect(JSON.stringify(report)).not.toContain(SECRET);

    // An expired slot is stale when the snapshot store says so, and a key that no planned widget
    // uses (an old snapshot of a removed widget) is not shown and does not count.
    const expired = healthReport(h.sources({ snapshots, isStale: (key) => key !== 'b', isPlanned: (key) => key !== 'c' }));
    expect(expired.slots.map((slot) => [slot.key, slot.status])).toEqual([
      ['a', 'stale'],
      ['b', 'ok'],
      ['d', 'loading'],
    ]);
    expect(expired.areas.providers).toEqual({ status: 'degraded', slots: 3, ok: 1, stale: 1, error: 0, loading: 1 });
    expect(healthReport(h.sources({ snapshots: [snapshot('b', 'ok')], isStale: () => true })).areas.providers.status).toBe('down');
  });

  it('the display area follows the coordinator state, and tells the result of the last refresh', async () => {
    const h = setup();
    expect(healthReport(h.sources({ coordinatorState: 'BOOTING', process: 'starting' })).areas.display.status).toBe('starting');
    h.bus.publish({ type: 'refresh.failed', reason: 'present_failed' });
    await tick();
    h.clock.advanceMonotonic(30 * S);
    expect(healthReport(h.sources({ coordinatorState: 'RECOVERING' })).areas.display).toEqual({
      status: 'degraded',
      state: 'RECOVERING',
      lastRefresh: { ok: false, ageMs: 30 * S, reason: 'present_failed' },
    });
    expect(healthReport(h.sources({ coordinatorState: 'DEGRADED' })).areas.display.status).toBe('down');
    // A retry whose frame is equal to the panel is skipped with no refresh event: the coordinator
    // is IDLE and the display is ok, also if the last refresh event was a failure.
    expect(healthReport(h.sources()).areas.display).toMatchObject({ status: 'ok', state: 'IDLE', lastRefresh: { ok: false } });
    h.bus.publish({ type: 'refresh.completed', frameHash: 'f' });
    await tick();
    expect(healthReport(h.sources()).areas.display).toEqual({ status: 'ok', state: 'IDLE', lastRefresh: { ok: true, ageMs: 0, reason: null } });
  });
});

describe('metrics (card 2.14)', () => {
  it('counts the renders and the refreshes, with the durations of the successful runs', async () => {
    const h = setup();
    h.bus.publish({ type: 'render.finished', ok: true, durationMs: 4 * S });
    h.bus.publish({ type: 'render.finished', ok: true, durationMs: 2 * S });
    h.bus.publish({ type: 'render.finished', ok: false, durationMs: 1 });
    h.bus.publish({ type: 'present.finished', ok: true, durationMs: 25 * S, failure: null });
    await tick();
    const { metrics } = healthReport(h.sources());
    expect(metrics.render).toEqual({ count: 3, failures: 1, lastMs: 2 * S, maxMs: 4 * S, meanMs: 3 * S });
    expect(metrics.refresh).toEqual({ count: 1, failures: 0, lastMs: 25 * S, maxMs: 25 * S, meanMs: 25 * S });
  });

  it('counts the BUSY, SPI and sleep failures of the display apart', async () => {
    const h = setup();
    h.bus.publish({ type: 'present.finished', ok: false, durationMs: 120 * S, failure: { kind: 'busy', code: 'timeout' } });
    h.bus.publish({ type: 'present.finished', ok: false, durationMs: 3 * S, failure: { kind: 'spi', code: 'driver-unavailable' } });
    h.bus.publish({ type: 'present.finished', ok: false, durationMs: 1, failure: { kind: 'spi', code: 'init-failed' } });
    h.bus.publish({ type: 'refresh.failed', reason: 'sleep_failed' });
    await tick();
    const { metrics } = healthReport(h.sources());
    expect(metrics.displayFailures).toEqual({ busy: 1, spi: 2, other: 0, sleep: 1 });
    expect(metrics.refresh).toEqual({ count: 3, failures: 3, lastMs: null, maxMs: null, meanMs: null });
  });

  it('stops counting after stop()', async () => {
    const h = setup();
    h.collector.stop();
    h.bus.publish({ type: 'render.finished', ok: true, durationMs: 5 });
    await tick();
    expect(healthReport(h.sources()).metrics.render.count).toBe(0);
  });
});
