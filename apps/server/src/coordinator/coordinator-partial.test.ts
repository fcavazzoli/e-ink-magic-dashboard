import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { marketQuote, snapshotKey } from '@magicdashboard/capabilities';
import type { ProviderCatalog } from '@magicdashboard/core';
import { hatE, hatEPartial, type DisplayAdapter, type DisplayProfile } from '@magicdashboard/display';
import { loadFonts, type RendererFont } from '@magicdashboard/renderer';
import { resvgRasterize } from '@magicdashboard/renderer/resvg';
import { defineWidget, movedBy, slot, z, type AnyWidget, type Assets, type RedrawRule, type WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Binding, Dashboard, DashboardId, IndexedFrame, PresentRequest, ProviderId, Snapshot, SnapshotKey, WidgetInstance } from '@magicdashboard/types';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createEventBus } from '../bus/event-bus.js';
import { createFakeClock } from '../clock/fake-clock.js';
import { createFakeTimers } from '../clock/fake-timers.js';
import { createLogger } from '../logger/logger.js';
import { openJsonStore } from '../store/json-store.js';
import type { DeviceSettings } from '../store/repositories.js';
import { createCoordinator } from './coordinator.js';

// ADR-0031 [PROPOSED]: the redraw rules of the widgets and the windowed refresh of the HAT (E),
// through the executor of the coordinator, with a recording adapter (no panel).

const S = 1000;
const MIN = 60 * S;
const WALL = '2026-12-09T10:00:00.000Z';

/** A widget that writes the price of its quote in black on white: each change of the price moves pixels. */
const priceText = (id: string, redraw: RedrawRule | undefined): AnyWidget =>
  defineWidget({
    id,
    version: 1,
    name: { es: id, en: id },
    data: { quote: slot(marketQuote) },
    config: z.object({}),
    size: { min: { w: 10, h: 10 }, default: { w: 200, h: 100 }, max: { w: 800, h: 480 } },
    freshness: { maxAgeMs: 24 * 3_600_000 },
    ...(redraw === undefined ? {} : { redraw }),
    render: ({ data, size, theme }) => ({
      type: 'div',
      props: {
        style: { display: 'flex', width: size.w, height: size.h, backgroundColor: theme.colors.bg, color: theme.colors.fg, fontSize: 40 },
        children: data.quote.value.price.toFixed(2),
      },
      key: null,
    }),
  }) as unknown as AnyWidget;

const widgets = [
  priceText('price-1pct', { significant: movedBy(0.01, (value) => (value as { price: number }).price) }),
  priceText('news-30min', { holdMs: 30 * MIN }),
];
const registry: WidgetRegistry = { get: (type) => widgets.find((widget) => widget.id === type), list: () => widgets };
const providers: ProviderCatalog = { provides: (providerId) => providerId === 'fake' };
const noAssets: Assets = {
  resolve: () => null,
  local: (file) => {
    throw new Error(`no local file ${file}`);
  },
};

const bindingOf = (symbol: string): Binding => ({ providerId: 'fake' as ProviderId, query: { symbol } });
const BTC = snapshotKey(marketQuote, bindingOf('BTC'));
const NEWS = snapshotKey(marketQuote, bindingOf('NEWS'));

const instance = (instanceId: string, widgetType: string, symbol: string, x: number): WidgetInstance =>
  ({
    instanceId,
    widgetType,
    widgetVersion: 1,
    layout: { x, y: 0, w: 200, h: 100, zIndex: 0 },
    config: {},
    bindings: { quote: bindingOf(symbol) },
  }) as unknown as WidgetInstance;

const dashboard: Dashboard = {
  schemaVersion: 1,
  id: 'd1' as DashboardId,
  name: 'd1',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [instance('price', 'price-1pct', 'BTC', 0), instance('news', 'news-30min', 'NEWS', 400)],
  updatedAt: WALL,
};

let fonts: readonly RendererFont[];
let dataDir: string;
beforeAll(async () => {
  fonts = await loadFonts();
});
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-coordinator-partial-'));
});
afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const harness = async (profile: DisplayProfile<IndexedFrame>) => {
  const clock = createFakeClock({ wall: WALL, bootId: 'boot-1' });
  const timers = createFakeTimers(clock);
  const bus = createEventBus({
    onSubscriberError: ({ error }) => {
      throw error;
    },
  });
  const logger = createLogger({ clock, level: 'fatal', destination: { write: () => undefined } });
  const { store } = await openJsonStore({ dataDir, widgets: registry });
  await store.dashboards.put(dashboard);
  const settings: DeviceSettings = { activeDashboardId: dashboard.id, dashboardOrder: [dashboard.id], locale: 'en-US', timeZone: 'UTC' };
  const snapshots = new Map<SnapshotKey, Snapshot>();
  const setPrice = (key: SnapshotKey, symbol: string, price: number) =>
    snapshots.set(key, {
      key,
      providerId: 'fake' as ProviderId,
      capabilityId: marketQuote.id,
      value: { data: { symbol, price, currency: 'USD', change: {} }, dataHash: `${symbol}${price}`, observedAt: WALL, fetchedAt: WALL },
      lastAttemptAt: WALL,
      lastError: null,
      seq: 1,
    });
  const requests: PresentRequest[] = [];
  const adapter: DisplayAdapter = {
    initialize: () => Promise.resolve(),
    present: (request) => {
      requests.push(request);
      return Promise.resolve();
    },
    sleep: () => Promise.resolve(),
    dispose: () => Promise.resolve(),
  };
  const coordinator = createCoordinator({
    device: { profile, adapter },
    clock,
    timers,
    bus,
    logger,
    lastRefresh: store.lastRefresh,
    dashboards: store.dashboards,
    settings: { get: () => settings },
    snapshots: { list: () => [...snapshots.values()] },
    registry,
    providers,
    fonts,
    rasterize: resvgRasterize,
    assetsFor: () => noAssets,
  });
  const flush = async () => {
    for (let round = 0; round < 3; round += 1) {
      await tick();
      await coordinator.settled();
    }
  };
  /** Moves the time by `ms` in steps of 10 s. */
  const run = async (ms: number) => {
    for (let done = 0; done < ms; done += 10 * S) {
      timers.advance(Math.min(10 * S, ms - done));
      await flush();
    }
  };
  /** New data for one key, then the time for the coalescing window and the cooldown. */
  const update = async (key: SnapshotKey, symbol: string, price: number) => {
    setPrice(key, symbol, price);
    bus.publish({ type: 'snapshot.updated', key });
    await run(2 * MIN);
  };
  return { bus, setPrice, coordinator, requests, run, update };
};

describe('redraw rules and windowed refresh (ADR-0031 [PROPOSED])', () => {
  it('a price move under 1 % does not refresh the panel; a move of 1 % refreshes only a window around the price', async () => {
    const h = await harness(hatEPartial);
    h.setPrice(BTC, 'BTC', 100);
    h.setPrice(NEWS, 'NEWS', 1);
    await h.coordinator.start();
    await h.run(30 * S);
    expect(h.requests.map((request) => request.mode)).toEqual(['full']);

    await h.update(BTC, 'BTC', 100.5);
    expect(h.requests).toHaveLength(1);

    await h.update(BTC, 'BTC', 101);
    expect(h.requests).toHaveLength(2);
    const partial = h.requests[1]!;
    expect(partial.mode).toBe('partial');
    if (partial.mode !== 'partial') return;
    // Inside the price tile (0..200 × 0..100), aligned to 4, with the bytes of that window only.
    expect(partial.region.x % 4).toBe(0);
    expect(partial.region.w % 4).toBe(0);
    expect(partial.region.x + partial.region.w).toBeLessThanOrEqual(200);
    expect(partial.region.y + partial.region.h).toBeLessThanOrEqual(100);
    expect(partial.bytes).toHaveLength((partial.region.w * partial.region.h) / 2);
    // Black text on white: the fast mode is allowed.
    expect(partial.fast).toBe(true);
    await h.coordinator.stop();
  });

  it('a tile with a hold keeps its pixels for 30 min, then shows the new data', async () => {
    const h = await harness(hatEPartial);
    h.setPrice(BTC, 'BTC', 100);
    h.setPrice(NEWS, 'NEWS', 1);
    await h.coordinator.start();
    await h.run(30 * S);

    await h.update(NEWS, 'NEWS', 2);
    expect(h.requests).toHaveLength(1);

    // At 30 min after the first refresh, the next data change of the news tile is drawn, in a window on the news tile.
    await h.run(28 * MIN);
    await h.update(NEWS, 'NEWS', 3);
    expect(h.requests).toHaveLength(2);
    const partial = h.requests[1]!;
    if (partial.mode !== 'partial') throw new Error('expected a partial refresh');
    expect(partial.region.x).toBeGreaterThanOrEqual(400);
    expect(partial.region.x + partial.region.w).toBeLessThanOrEqual(600);
    await h.coordinator.stop();
  });

  it('a manual refresh is full and draws the data that the rules held', async () => {
    const h = await harness(hatEPartial);
    h.setPrice(BTC, 'BTC', 100);
    h.setPrice(NEWS, 'NEWS', 1);
    await h.coordinator.start();
    await h.run(30 * S);
    h.setPrice(BTC, 'BTC', 100.2);
    await h.update(NEWS, 'NEWS', 2);
    expect(h.requests).toHaveLength(1);

    h.bus.publish({ type: 'refresh.requested', force: true });
    await h.run(2 * MIN);
    expect(h.requests.map((request) => request.mode)).toEqual(['full', 'full']);
    // The held data is on the panel now: the same data gives no new refresh.
    await h.update(NEWS, 'NEWS', 2);
    expect(h.requests).toHaveLength(2);
    await h.coordinator.stop();
  });

  it('the full-refresh profile never sends a partial request, and still applies the redraw rules', async () => {
    const h = await harness(hatE);
    h.setPrice(BTC, 'BTC', 100);
    h.setPrice(NEWS, 'NEWS', 1);
    await h.coordinator.start();
    await h.run(30 * S);
    await h.update(BTC, 'BTC', 100.5);
    // The hat-e policy waits 180 s between refreshes.
    await h.run(2 * MIN);
    expect(h.requests).toHaveLength(1);
    await h.update(BTC, 'BTC', 102);
    await h.run(2 * MIN);
    expect(h.requests.map((request) => request.mode)).toEqual(['full', 'full']);
    await h.coordinator.stop();
  });
});
