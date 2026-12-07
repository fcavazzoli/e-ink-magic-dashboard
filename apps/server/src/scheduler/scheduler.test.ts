import { marketQuote, snapshotKey } from '@magicdashboard/capabilities';
import type { ProviderCatalog } from '@magicdashboard/core';
import { hatERefreshPolicy } from '@magicdashboard/display';
import { defineProviderManifest, noAuth, type ProviderQuota } from '@magicdashboard/sdk/manifest';
import { defineProvider, PROVIDER_TIMEOUT_MS, type AnyProvider, type HttpClient, type RetryOptions } from '@magicdashboard/sdk/provider';
import { defineWidget, slot, z, type AnyWidget, type WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Binding, ConnectionId, Dashboard, DashboardId, DomainEvent, ProviderId, Snapshot, SnapshotKey, WidgetInstance } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { createEventBus } from '../bus/event-bus.js';
import { createFakeClock, type FakeClock } from '../clock/fake-clock.js';
import { createFakeTimers, type FakeTimers } from '../clock/fake-timers.js';
import { createLogger, type Logger } from '../logger/logger.js';
import { createQuotaGates, type QuotaGates } from '../quota/quota-gates.js';
import { createSnapshotStore, type SnapshotStore } from '../snapshots/snapshot-store.js';
import type { QuotaCount, QuotaCounterRepository, SnapshotRepository } from '../store/repositories.js';
import { QUOTA_MONTH_MS, SCHEDULER_MARGIN_EXTRA_MS } from './plan.js';
import { SCHEDULER_JITTER_MS, SCHEDULER_MAX_RETRY_AFTER_MS, createScheduler, type Scheduler } from './scheduler.js';

const MIN = 60_000;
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

const widgets = [widget('price', 15 * MIN), widget('ticker', 5 * MIN)];
const registry: WidgetRegistry = { get: (type) => widgets.find((item) => item.id === type), list: () => widgets };
const catalog: ProviderCatalog = { provides: (providerId) => providerId === 'coingecko' };

const binding = (symbol: string): Binding => ({ providerId: 'coingecko' as ProviderId, query: { symbol } });
const keyOf = (symbol: string): SnapshotKey => snapshotKey(marketQuote, binding(symbol));

let nextId = 0;
const instance = (widgetType: string, symbol: string): WidgetInstance =>
  ({
    instanceId: `i${nextId++}`,
    widgetType,
    widgetVersion: 1,
    layout: { x: 0, y: 0, w: 100, h: 100, zIndex: 0 },
    config: {},
    bindings: { quote: binding(symbol) },
  }) as unknown as WidgetInstance;
const dashboard = (id: string, ...items: WidgetInstance[]): Dashboard =>
  ({ schemaVersion: 1, id, name: id, canvas: { width: 800, height: 480, background: 'bg' }, widgets: items, updatedAt: '2026-12-05T10:00:00.000Z' }) as unknown as Dashboard;

/** A `SnapshotRepository` in memory (the file behavior is tested in card 1.14). */
const memoryRepository = (initial: Snapshot[] = []): SnapshotRepository => {
  const items = new Map(initial.map((snapshot) => [snapshot.key, snapshot]));
  return {
    get: (key) => items.get(key),
    list: () => [...items.values()],
    save: async (snapshot) => {
      items.set(snapshot.key, snapshot);
      return { written: false };
    },
  };
};

type DeviceOptions = {
  /** Wraps the timers of the scheduler (for example to refuse a delay that Node cannot wait). */
  wrapTimers?: (timers: FakeTimers) => FakeTimers;
  dashboards: Dashboard[];
  active: string | null;
  quota?: ProviderQuota;
  online?: boolean;
  synced?: boolean;
  snapshots?: Snapshot[];
  random?: () => number;
  logger?: Logger;
  /** Replaces the image ingest (default: no images). */
  ingest?: () => Promise<[]>;
  /** The provider of the fixture needs no network, as the system provider (default: false). */
  worksOffline?: boolean;
  /** The status and headers of each HTTP answer (default: 200, no headers). */
  answer?: () => { status: number; headers: Record<string, string> };
  /** The quota gates of the server (card 2.7); default: none. */
  quotaGates?: (clock: FakeClock) => QuotaGates;
  retry?: RetryOptions;
};

type Device = {
  scheduler: Scheduler;
  store: SnapshotStore;
  clock: FakeClock;
  timers: FakeTimers;
  events: DomainEvent[];
  /** The symbols that the provider got, in order. */
  calls: string[];
  /** The order of the image ingest and the snapshot record of each request. */
  steps: string[];
  state: { dashboards: Dashboard[]; active: string | null; online: boolean; synced: boolean };
  publish: (event: DomainEvent) => void;
  /** Lets the requests and the bus events end. */
  flush: () => Promise<void>;
  /** Moves the monotonic and the wall-clock time together by exactly `ms`, `stepMs` at a time; `check` runs after each step. */
  run: (ms: number, check?: () => void, stepMs?: number) => Promise<void>;
};

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const startDevice = (options: DeviceOptions): Device => {
  const clock = createFakeClock({ wall: '2026-12-05T10:00:00.000Z' });
  const state = { dashboards: options.dashboards, active: options.active, online: options.online ?? true, synced: options.synced ?? true };
  const syncedClock = { ...clock, isWallTimeSynced: () => state.synced };
  const timers = createFakeTimers(clock);
  const bus = createEventBus({ onSubscriberError: ({ error }) => { throw error; } });
  const events: DomainEvent[] = [];
  for (const type of ['snapshot.updated', 'snapshot.stale'] as const) bus.subscribe(type, (event) => void events.push(event));
  const calls: string[] = [];
  const steps: string[] = [];

  const manifest = defineProviderManifest({
    id: 'coingecko',
    name: { es: 'CoinGecko', en: 'CoinGecko' },
    auth: noAuth(),
    configSchema: z.object({}),
    hosts: ['api.coingecko.com'],
    quota: options.quota ?? { perMinute: 30 },
    provides: [marketQuote],
  });
  const provider = defineProvider(manifest, {
    fetch: {
      'market.quote': async ({ query, http }) => {
        const symbol = String(query['symbol']);
        calls.push(symbol);
        await http.get('https://api.coingecko.com/api/v3/simple/price');
        return { symbol, price: calls.length, currency: 'USD', change: {} };
      },
    },
  }) as unknown as AnyProvider;

  // The store reads the plan of the scheduler, which is made after it (as in the composition root).
  const late: { scheduler?: Scheduler } = {};
  const store = createSnapshotStore({
    repository: memoryRepository(options.snapshots),
    bus,
    clock: syncedClock,
    timers,
    maxAgeMsOf: (key) => late.scheduler?.maxAgeMsOf(key),
  });
  const silent = createLogger({ clock, level: 'silent' });
  const gates = options.quotaGates?.(clock);
  const scheduler = createScheduler({
    clock: syncedClock,
    timers: options.wrapTimers?.(timers) ?? timers,
    random: options.random ?? (() => 0.5),
    bus,
    logger: options.logger ?? silent,
    network: { isOnline: () => state.online },
    dashboards: () => state.dashboards,
    activeDashboardId: () => state.active as DashboardId | null,
    registry,
    providers: catalog,
    providerOf: (id) => (id === 'coingecko' ? provider : undefined),
    runtimeFor: ({ logger }) => {
      const http: HttpClient = {
        request: async (url) => {
          logger.debug({ host: new URL(url).host }, 'http request');
          const { status, headers } = options.answer?.() ?? { status: 200, headers: {} };
          return { status, headers, text: async () => '{}', json: async () => ({}), bytes: async () => new Uint8Array() };
        },
      };
      return { config: {}, http };
    },
    snapshots: {
      get: (key) => store.get(key),
      rescheduleStaleTimers: () => store.rescheduleStaleTimers(),
      record: (outcome) => {
        steps.push(`record:${outcome.key}`);
        return store.record(outcome);
      },
    },
    images: {
      ingest: async (source) => {
        steps.push(`ingest:${String((source.data as { symbol: string }).symbol)}`);
        return options.ingest === undefined ? [] : options.ingest();
      },
    },
    minIntervalMs: hatERefreshPolicy.minIntervalMs,
    worksOffline: () => options.worksOffline ?? false,
    ...(gates === undefined ? {} : { quotaGateFor: (providerId: ProviderId, connectionId: ConnectionId | undefined, quota: ProviderQuota) => gates.gateFor(providerId, connectionId, quota) }),
    ...(options.retry === undefined ? {} : { retry: options.retry }),
  });
  late.scheduler = scheduler;

  const flush = async () => {
    for (let i = 0; i < 3; i++) {
      await tick();
      timers.advance(0); // the timers that are due now (a request "at once")
      await scheduler.settled();
    }
  };

  return {
    scheduler,
    store,
    clock,
    timers,
    events,
    calls,
    steps,
    state,
    publish: (event) => bus.publish(event),
    flush,
    async run(ms, check, stepMs = 1_000) {
      for (let done = 0; done < ms; done += stepMs) {
        const step = Math.min(stepMs, ms - done);
        clock.advanceWall(step);
        timers.advance(step);
        await flush();
        check?.();
      }
    },
  };
};

const ageMs = (device: Device, symbol: string): number => {
  const fetchedAt = device.store.get(keyOf(symbol))?.value?.fetchedAt;
  if (fetchedAt === undefined) throw new Error(`no value for ${symbol}`);
  return device.clock.wallNow().getTime() - Date.parse(fetchedAt);
};

describe('scheduler: keys and freshness', () => {
  it('makes one request for two widgets with the same key, and ingests the images before the record', async () => {
    const device = startDevice({ dashboards: [dashboard('a', instance('price', 'BTC'), instance('ticker', 'BTC'))], active: 'a' });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    expect(device.calls).toEqual(['BTC']);
    expect(device.steps).toEqual(['ingest:BTC', `record:${keyOf('BTC')}`]);
    // The smallest maxAgeMs of the two widgets is the one of the key.
    expect(device.scheduler.maxAgeMsOf(keyOf('BTC'))).toBe(5 * MIN);
  });

  it('with a maxAgeMs of 15 min and a sufficient quota, the data is never older than 15 min', async () => {
    const device = startDevice({ dashboards: [dashboard('a', instance('price', 'BTC'), instance('price', 'ETH'))], active: 'a' });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    let oldest = 0;
    await device.run(3 * 60 * MIN, () => {
      oldest = Math.max(oldest, ageMs(device, 'BTC'), ageMs(device, 'ETH'));
    }, 5_000);
    expect(oldest).toBeLessThanOrEqual(15 * MIN);
    expect(device.events.filter((event) => event.type === 'snapshot.stale')).toEqual([]);
    expect(device.scheduler.warnings()).toEqual([]);
    // The interval is maxAgeMs − margin (minIntervalMs of the profile + 30 s), not shorter.
    const interval = 15 * MIN - hatERefreshPolicy.minIntervalMs - SCHEDULER_MARGIN_EXTRA_MS;
    expect(device.calls.filter((symbol) => symbol === 'BTC').length).toBe(1 + Math.floor((3 * 60 * MIN) / interval));
  });

  it('with a small quota, makes the interval longer and gives a warning for each key', async () => {
    // 3000 requests a month for the provider, shared by two keys.
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'), instance('price', 'ETH'))],
      active: 'a',
      quota: { perMonth: 3000 },
    });
    device.scheduler.start();
    const intervalMs = Math.ceil((QUOTA_MONTH_MS / 3000) * 2);
    expect(device.scheduler.warnings()).toEqual(
      ['BTC', 'ETH'].map((symbol) => ({
        code: 'quota',
        key: keyOf(symbol),
        providerId: 'coingecko',
        capabilityId: 'market.quote',
        maxAgeMs: 15 * MIN,
        requestedIntervalMs: 15 * MIN - hatERefreshPolicy.minIntervalMs - SCHEDULER_MARGIN_EXTRA_MS,
        intervalMs,
      })),
    );
    await device.run(SCHEDULER_JITTER_MS);
    expect(device.calls.sort()).toEqual(['BTC', 'ETH']);
    // The first requests were at 15 s (jitter 0.5 × 30 s); now is 30 s.
    await device.run(intervalMs - 16_000, undefined, 10_000);
    expect(device.calls).toHaveLength(2);
    await device.run(2_000);
    expect(device.calls).toHaveLength(4);
  });
});

describe('scheduler: quota across dashboards', () => {
  it('a change of the active dashboard does not make the requests of one provider more frequent than its quota', async () => {
    // 3000 requests a month for the provider; dashboard `a` binds BTC and `b` binds ETH.
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC')), dashboard('b', instance('price', 'ETH'))],
      active: 'a',
      quota: { perMonth: 3000 },
    });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    const spacingMs = QUOTA_MONTH_MS / 3000;
    const durationMs = 24 * 60 * MIN;
    // The dashboard changes each 5 min for one day (a button rotation).
    for (let done = 0; done < durationMs; done += 5 * MIN) {
      device.state.active = device.state.active === 'a' ? 'b' : 'a';
      device.publish({ type: 'dashboard.activated', id: device.state.active as DashboardId });
      await device.flush();
      await device.run(5 * MIN, undefined, MIN);
    }
    // Two first requests (one for each key), then at most one request each spacing.
    expect(device.calls.length).toBeLessThanOrEqual(2 + Math.floor(durationMs / spacingMs));
    expect(device.calls).toContain('ETH');
  });
});

describe('scheduler: long intervals', () => {
  it('waits an interval longer than a Node timer in more than one timer, with no early request', async () => {
    const NODE_MAX_DELAY_MS = 2 ** 31 - 1;
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'))],
      active: 'a',
      quota: { perMonth: 1 },
      wrapTimers: (timers) => ({
        ...timers,
        after: (ms, callback) => {
          if (ms > NODE_MAX_DELAY_MS) throw new RangeError(`a Node timer cannot wait ${ms} ms`);
          return timers.after(ms, callback);
        },
      }),
    });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    expect(device.calls).toEqual(['BTC']);
    await device.run(QUOTA_MONTH_MS - 2 * MIN, undefined, 60 * MIN);
    expect(device.calls).toEqual(['BTC']);
    await device.run(2 * MIN);
    expect(device.calls).toEqual(['BTC', 'BTC']);
  });
});

describe('scheduler: active dashboard', () => {
  it('makes no request for the keys of an inactive dashboard', async () => {
    const device = startDevice({ dashboards: [dashboard('a', instance('price', 'BTC')), dashboard('b', instance('price', 'ETH'))], active: 'a' });
    device.scheduler.start();
    await device.run(2 * 60 * MIN, undefined, 10_000);
    expect(device.calls).not.toContain('ETH');
    expect(device.calls).toContain('BTC');
  });

  it('with no active dashboard, makes no request', async () => {
    const device = startDevice({ dashboards: [dashboard('a', instance('price', 'BTC'))], active: null });
    device.scheduler.start();
    await device.run(60 * MIN, undefined, 10_000);
    expect(device.calls).toEqual([]);
  });

  it('when a dashboard becomes active, requests its expired keys at once, and not its fresh keys', async () => {
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC')), dashboard('b', instance('price', 'ETH'), instance('price', 'BTC'))],
      active: 'a',
    });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    expect(device.calls).toEqual(['BTC']);

    device.state.active = 'b';
    device.publish({ type: 'dashboard.activated', id: 'b' as DashboardId });
    await device.flush(); // no time passes
    expect(device.calls).toEqual(['BTC', 'ETH']);
  });

  it('a new widget on the active dashboard is requested at once', async () => {
    const device = startDevice({ dashboards: [dashboard('a', instance('price', 'BTC'))], active: 'a' });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    device.state.dashboards = [dashboard('a', instance('price', 'BTC'), instance('price', 'SOL'))];
    device.publish({ type: 'dashboard.changed', id: 'a' as DashboardId });
    await device.flush();
    expect(device.calls).toEqual(['BTC', 'SOL']);
  });

  it('sets the stale timers again when the active dashboard changes', async () => {
    const device = startDevice({ dashboards: [dashboard('a', instance('price', 'BTC')), dashboard('b', instance('price', 'ETH'))], active: 'a' });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    // Offline: no new request. The key of `a` would become stale after 15 min.
    device.state.online = false;
    device.publish({ type: 'network.changed', online: false });
    device.state.active = 'b';
    device.publish({ type: 'dashboard.activated', id: 'b' as DashboardId });
    await device.flush();
    await device.run(30 * MIN, undefined, 10_000);
    // No widget of the active dashboard uses the key of `a`: no stale timer, so no `snapshot.stale`.
    expect(device.events.filter((event) => event.type === 'snapshot.stale')).toEqual([]);

    device.state.active = 'a';
    device.publish({ type: 'dashboard.activated', id: 'a' as DashboardId });
    await device.flush();
    expect(device.events.filter((event) => event.type === 'snapshot.stale')).toEqual([{ type: 'snapshot.stale', key: keyOf('BTC') }]);
  });
});

describe('scheduler: network and clock', () => {
  it('a key of a provider that needs no network, in flight at network.changed, is requested again at once when it ends', async () => {
    const late: { device?: Device; changeInFlight: boolean } = { changeInFlight: false };
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'))],
      active: 'a',
      worksOffline: true,
      // The network changes while the request waits in the image ingest: the request read the old state.
      ingest: async () => {
        if (!late.changeInFlight || late.device === undefined) return [];
        late.changeInFlight = false;
        late.device.state.online = false;
        late.device.publish({ type: 'network.changed', online: false });
        for (let i = 0; i < 3; i++) await tick();
        return [];
      },
    });
    late.device = device;
    device.scheduler.start();
    await device.flush();
    expect(device.calls).toEqual(['BTC']);

    late.changeInFlight = true;
    await device.run(60 * MIN, () => {
      if (device.calls.length === 2) throw new Error('the key was not requested again after the change');
    });
    // The second request and the new one at once end in the same step; no time passes between them.
    expect(device.calls.length).toBeGreaterThanOrEqual(3);
  });

  it('makes no attempt offline; when the network comes back, requests the expired keys with jitter', async () => {
    const device = startDevice({ dashboards: [dashboard('a', instance('price', 'BTC'))], active: 'a', random: () => 0.5 });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    expect(device.calls).toEqual(['BTC']);

    device.state.online = false;
    device.publish({ type: 'network.changed', online: false });
    await device.flush();
    await device.run(2 * 60 * MIN, undefined, 10_000);
    expect(device.calls).toEqual(['BTC']);

    device.state.online = true;
    device.publish({ type: 'network.changed', online: true });
    await device.flush();
    await device.run(0.5 * SCHEDULER_JITTER_MS - 1_000);
    expect(device.calls).toEqual(['BTC']);
    await device.run(1_000);
    expect(device.calls).toEqual(['BTC', 'BTC']);
  });

  it('spreads the expired keys at start-up with the injected random source', async () => {
    const values = [0, 0.9];
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'), instance('price', 'ETH'))],
      active: 'a',
      random: () => values.shift() ?? 0,
    });
    device.scheduler.start();
    await device.flush();
    expect(device.calls).toEqual(['BTC']);
    await device.run(0.9 * SCHEDULER_JITTER_MS - 1_000);
    expect(device.calls).toEqual(['BTC']);
    await device.run(1_000);
    expect(device.calls).toEqual(['BTC', 'ETH']);
  });

  it('a change of an inactive dashboard during the jitter does not request the waiting keys at once', async () => {
    const values = [0, 0.9];
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'), instance('price', 'ETH')), dashboard('b', instance('price', 'SOL'))],
      active: 'a',
      random: () => values.shift() ?? 0,
    });
    device.scheduler.start();
    await device.flush();
    expect(device.calls).toEqual(['BTC']);
    await device.run(2_000);
    device.state.dashboards = [device.state.dashboards[0]!, dashboard('b', instance('price', 'DOT'))];
    device.publish({ type: 'dashboard.changed', id: 'b' as DashboardId });
    await device.flush();
    expect(device.calls).toEqual(['BTC']);
    await device.run(0.9 * SCHEDULER_JITTER_MS - 3_000);
    expect(device.calls).toEqual(['BTC']);
    await device.run(1_000);
    expect(device.calls).toEqual(['BTC', 'ETH']);
  });

  it('does not poll without time.synced, and starts after it', async () => {
    const device = startDevice({ dashboards: [dashboard('a', instance('price', 'BTC'))], active: 'a', synced: false });
    device.scheduler.start();
    await device.run(60 * MIN, undefined, 10_000);
    expect(device.calls).toEqual([]);

    device.state.synced = true;
    device.publish({ type: 'time.synced' });
    await device.flush();
    await device.run(SCHEDULER_JITTER_MS);
    expect(device.calls).toEqual(['BTC']);
  });
});

describe('scheduler: start-up and records', () => {
  const saved = (symbol: string, lastAttemptAt: string, seq: number): Snapshot => ({
    key: keyOf(symbol),
    providerId: 'coingecko' as ProviderId,
    capabilityId: marketQuote.id,
    value: { data: { symbol, price: 99_999, currency: 'USD', change: {} }, dataHash: 'old', observedAt: lastAttemptAt, fetchedAt: lastAttemptAt },
    lastAttemptAt,
    lastError: null,
    seq,
  } as Snapshot);

  it('does not request a key whose saved snapshot is still fresh, and records over the seq of the saved snapshot', async () => {
    // Saved 2 min before the start, with seq 7 from an earlier run of the process.
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'))],
      active: 'a',
      snapshots: [saved('BTC', '2026-12-05T09:58:00.000Z', 7)],
    });
    device.scheduler.start();
    const interval = 15 * MIN - hatERefreshPolicy.minIntervalMs - SCHEDULER_MARGIN_EXTRA_MS;
    await device.run(interval - 2 * MIN - 1_000, undefined, 5_000);
    expect(device.calls).toEqual([]);
    await device.run(1_000);
    expect(device.calls).toEqual(['BTC']);
    expect(device.store.get(keyOf('BTC'))?.seq).toBe(8);
    expect(device.store.get(keyOf('BTC'))?.value?.data).toEqual({ symbol: 'BTC', price: 1, currency: 'USD', change: {} });
    expect(ageMs(device, 'BTC')).toBe(0);
  });

  it('when the image ingest fails, records the result of the provider and publishes snapshot.updated', async () => {
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'))],
      active: 'a',
      random: () => 0,
      ingest: async () => {
        throw new Error('the image cache failed');
      },
    });
    device.scheduler.start();
    await device.flush();
    expect(device.calls).toEqual(['BTC']);
    expect(device.store.get(keyOf('BTC'))?.value?.data).toEqual({ symbol: 'BTC', price: 1, currency: 'USD', change: {} });
    expect(device.events).toEqual([{ type: 'snapshot.updated', key: keyOf('BTC') }]);
  });

  it('when the next timer of a key cannot be set after a request, logs the error and does not reject', async () => {
    const intervalMs = 15 * MIN - hatERefreshPolicy.minIntervalMs - SCHEDULER_MARGIN_EXTRA_MS;
    const lines: Array<Record<string, unknown>> = [];
    const logger = createLogger({
      clock: createFakeClock(),
      level: 'error',
      destination: { write: (chunk: string) => void lines.push(JSON.parse(chunk) as Record<string, unknown>) },
    });
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'))],
      active: 'a',
      random: () => 0,
      logger,
      wrapTimers: (timers) => ({
        ...timers,
        after: (ms, callback) => {
          if (ms === intervalMs) throw new Error('the timers failed');
          return timers.after(ms, callback);
        },
      }),
    });
    device.scheduler.start();
    await device.flush();
    expect(device.calls).toEqual(['BTC']);
    expect(lines.map((line) => line['msg'])).toEqual(['provider request: the next request of the key was not scheduled']);
  });

  it('each log line of a request has the job id of that request', async () => {
    const lines: Array<Record<string, unknown>> = [];
    const logger = createLogger({
      clock: createFakeClock(),
      level: 'debug',
      destination: { write: (chunk: string) => void lines.push(JSON.parse(chunk) as Record<string, unknown>) },
    });
    const device = startDevice({ dashboards: [dashboard('a', instance('price', 'BTC'), instance('price', 'ETH'))], active: 'a', logger, random: () => 0 });
    device.scheduler.start();
    await device.flush();
    expect(device.calls.sort()).toEqual(['BTC', 'ETH']);

    const requestLines = lines.filter((line) => typeof line['msg'] === 'string');
    expect(requestLines.length).toBeGreaterThanOrEqual(6); // started, http request, done: for each key
    expect(requestLines.every((line) => typeof line['jobId'] === 'string' && line['jobId'] !== '')).toBe(true);
    const jobOf = (key: SnapshotKey) => new Set(requestLines.filter((line) => line['key'] === key).map((line) => line['jobId']));
    expect(jobOf(keyOf('BTC')).size).toBe(1);
    expect(jobOf(keyOf('ETH')).size).toBe(1);
    expect([...jobOf(keyOf('BTC'))][0]).not.toBe([...jobOf(keyOf('ETH'))][0]);
    expect(requestLines.filter((line) => line['msg'] === 'http request')).toHaveLength(2);
  });
});

describe('scheduler: Retry-After and quota (card 2.7)', () => {
  /** An in-memory monthly counter (the file behavior is tested with the store in quota-gates.test.ts). */
  const memoryCounters = (): QuotaCounterRepository => {
    const counts = new Map<string, QuotaCount>();
    return {
      get: (group) => counts.get(group),
      change: async (group, decide) => {
        const next = decide(counts.get(group));
        if (next !== undefined) counts.set(group, next);
        return next;
      },
    };
  };
  const gatesFor = (clock: FakeClock) => createQuotaGates({ clock, counters: memoryCounters(), logger: createLogger({ clock, level: 'silent' }) });

  it('a 429 with a Retry-After longer than the cap: the key waits for the Retry-After, not for its interval', async () => {
    let answers = 0;
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'))],
      active: 'a',
      answer: () => (answers++ === 0 ? { status: 429, headers: { 'retry-after': '7200' } } : { status: 200, headers: {} }),
      quotaGates: gatesFor,
      retry: { random: () => 0 },
    });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    expect(device.calls).toEqual(['BTC']);
    expect(device.store.get(keyOf('BTC'))?.lastError?.code).toBe('rate_limited');
    // The interval of the key is 11.5 min; the service asked for 2 h. The first request was at 15 s.
    await device.run(2 * 60 * MIN - 16_000, undefined, 60_000);
    expect(device.calls).toEqual(['BTC']);
    await device.run(2_000);
    expect(device.calls).toEqual(['BTC', 'BTC']);
    expect(device.store.get(keyOf('BTC'))?.value).not.toBeNull();
  });

  it('a 429 of one key also makes the other keys of the same (provider, connection) wait', async () => {
    let answers = 0;
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'), instance('price', 'ETH'))],
      active: 'a',
      // The jitter of the first key is 0 s, of the second key 27 s: the 429 comes before the second request.
      random: (() => {
        const values = [0, 0.9];
        return () => values.shift() ?? 0;
      })(),
      answer: () => (answers++ === 0 ? { status: 429, headers: { 'retry-after': '3600' } } : { status: 200, headers: {} }),
      quotaGates: gatesFor,
      retry: { random: () => 0 },
    });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    // The first key got the 429; the gate refused the second key without a request.
    expect(answers).toBe(1);
    await device.run(60 * MIN - SCHEDULER_JITTER_MS - 1_000, undefined, 60_000);
    expect(answers).toBe(1);
    await device.run(2_000);
    expect(answers).toBe(3);
  });

  it('a 5xx is retried with backoff inside one request of the key', async () => {
    let answers = 0;
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'))],
      active: 'a',
      answer: () => (answers++ < 2 ? { status: 503, headers: {} } : { status: 200, headers: {} }),
      quotaGates: gatesFor,
      retry: { random: () => 0 },
    });
    device.scheduler.start();
    // `run` waits for the requests in flight; a request that waits for its backoff needs the
    // time to move, so this test moves the time without that wait.
    for (let elapsed = 0; elapsed < SCHEDULER_JITTER_MS + 5_000; elapsed += 100) {
      device.clock.advanceWall(100);
      device.timers.advance(100);
      for (let i = 0; i < 5; i++) await tick();
    }
    await device.flush();
    expect(answers).toBe(3);
    expect(device.store.get(keyOf('BTC'))?.lastError ?? null).toBeNull();
    expect(device.store.get(keyOf('BTC'))?.value).not.toBeNull();
  });

  it('with a small monthly quota, the counter of the gate and the interval of the plan agree: no refusal in a month', async () => {
    const counters = memoryCounters();
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'), instance('price', 'ETH'))],
      active: 'a',
      quota: { perMonth: 20 },
      quotaGates: (clock) => createQuotaGates({ clock, counters, logger: createLogger({ clock, level: 'silent' }) }),
      // The test moves 1 h at a time: the 10 s timeout of a request would fire in the same step,
      // before the answer. The answers here are at once, so the timeout timer is dropped.
      wrapTimers: (timers) => ({ ...timers, after: (ms, callback) => (ms === PROVIDER_TIMEOUT_MS ? () => {} : timers.after(ms, callback)) }),
      retry: { random: () => 0 },
    });
    device.scheduler.start();
    await device.run(QUOTA_MONTH_MS, undefined, 60 * MIN);
    expect(device.calls.length).toBeLessThanOrEqual(20);
    expect(device.events.some((event) => event.type === 'snapshot.updated')).toBe(true);
    expect(device.store.get(keyOf('BTC'))?.lastError ?? null).toBeNull();
    expect(device.store.get(keyOf('ETH'))?.lastError ?? null).toBeNull();
  });

  it('a Retry-After of one year makes the key wait at most SCHEDULER_MAX_RETRY_AFTER_MS', async () => {
    let answers = 0;
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'))],
      active: 'a',
      answer: () => (answers++ === 0 ? { status: 429, headers: { 'retry-after': String(365 * 24 * 3600) } } : { status: 200, headers: {} }),
      quotaGates: gatesFor,
      retry: { random: () => 0 },
    });
    device.scheduler.start();
    await device.run(SCHEDULER_JITTER_MS);
    expect(answers).toBe(1);
    // The first request was at 15 s; now is 30 s.
    await device.run(SCHEDULER_MAX_RETRY_AFTER_MS - 16_000, undefined, 60 * MIN);
    expect(answers).toBe(1);
    await device.run(2_000);
    expect(answers).toBe(2);
  });

  it('stop() aborts a request that waits for its backoff: settled() resolves, no new attempt, and nothing is recorded', async () => {
    let answers = 0;
    const device = startDevice({
      dashboards: [dashboard('a', instance('price', 'BTC'))],
      active: 'a',
      random: () => 0,
      answer: () => (answers++, { status: 503, headers: {} }),
      quotaGates: gatesFor,
      retry: { random: () => 0 },
    });
    device.scheduler.start();
    device.timers.advance(0);
    for (let i = 0; i < 5; i++) await tick();
    expect(answers).toBe(1);
    device.scheduler.stop();
    await device.scheduler.settled();
    device.timers.advance(60_000);
    for (let i = 0; i < 5; i++) await tick();
    expect(answers).toBe(1);
    expect(device.store.get(keyOf('BTC'))).toBeUndefined();
  });
});
