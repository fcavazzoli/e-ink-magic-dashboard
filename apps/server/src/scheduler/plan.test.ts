import { marketQuote, snapshotKey } from '@magicdashboard/capabilities';
import type { ProviderCatalog } from '@magicdashboard/core';
import { defineWidget, slot, z, type AnyWidget, type WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Binding, ConnectionId, Dashboard, ProviderId, WidgetInstance } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { SCHEDULER_MARGIN_EXTRA_MS, SCHEDULER_MIN_INTERVAL_MS, planKeys } from './plan.js';

const MIN = 60_000;
const MIN_INTERVAL_MS = 180_000;
const empty = () => ({ type: 'div', props: { style: { display: 'flex' } }, key: null });
const widget = (id: string, maxAgeMs: number, many = false) =>
  defineWidget({
    id,
    version: 1,
    name: { es: id, en: id },
    data: { quote: many ? slot(marketQuote, { many: true, max: 2 }) : slot(marketQuote) },
    config: z.object({}),
    size: { min: { w: 50, h: 50 }, default: { w: 100, h: 100 }, max: { w: 800, h: 480 } },
    freshness: { maxAgeMs },
    render: empty,
  }) as unknown as AnyWidget;

const widgets = [widget('price', 15 * MIN), widget('fast', MIN), widget('list', 5 * MIN, true)];
const registry: WidgetRegistry = { get: (type) => widgets.find((item) => item.id === type), list: () => widgets };
const providers: ProviderCatalog = { provides: (providerId) => providerId === 'coingecko' };

const binding = (symbol: string, connectionId?: string): Binding => ({
  providerId: 'coingecko' as ProviderId,
  ...(connectionId === undefined ? {} : { connectionId: connectionId as ConnectionId }),
  query: { symbol },
});
const instance = (widgetType: string, bind: WidgetInstance['bindings'][string]): WidgetInstance =>
  ({ instanceId: `${widgetType}-${JSON.stringify(bind)}`, widgetType, widgetVersion: 1, layout: { x: 0, y: 0, w: 100, h: 100, zIndex: 0 }, config: {}, bindings: { quote: bind } }) as unknown as WidgetInstance;
const dashboard = (...items: WidgetInstance[]): Dashboard =>
  ({ schemaVersion: 1, id: 'a', name: 'a', canvas: { width: 800, height: 480, background: 'bg' }, widgets: items, updatedAt: '2026-12-05T10:00:00.000Z' }) as unknown as Dashboard;

describe('planKeys', () => {
  it('uses maxAgeMs − (minIntervalMs + 30 s), and at least one minute for a short maxAgeMs', () => {
    const plan = planKeys([dashboard(instance('price', binding('BTC')), instance('fast', binding('ETH')))], {
      registry,
      providers,
      quotaOf: () => ({}),
      minIntervalMs: MIN_INTERVAL_MS,
    });
    expect(plan.keys.get(snapshotKey(marketQuote, binding('BTC')))?.intervalMs).toBe(15 * MIN - MIN_INTERVAL_MS - SCHEDULER_MARGIN_EXTRA_MS);
    expect(plan.keys.get(snapshotKey(marketQuote, binding('ETH')))?.intervalMs).toBe(SCHEDULER_MIN_INTERVAL_MS);
    expect(plan.warnings).toEqual([]);
  });

  it('shares the quota between the keys of one connection, not between connections', () => {
    // 1 request a minute: one key alone fits in the 1 min floor; three keys need 3 min each.
    const deps = { registry, providers, quotaOf: () => ({ perMinute: 1 }), minIntervalMs: MIN_INTERVAL_MS };
    const shared = planKeys([dashboard(...['A', 'B', 'C'].map((symbol) => instance('fast', binding(symbol))))], deps);
    expect([...shared.keys.values()].map((key) => key.intervalMs)).toEqual([3 * MIN, 3 * MIN, 3 * MIN]);
    expect(shared.warnings.map((warning) => warning.key)).toEqual([...shared.keys.keys()]);

    const separate = planKeys([dashboard(...['c1', 'c2', 'c3'].map((connection) => instance('fast', binding('BTC', connection))))], deps);
    expect([...separate.keys.values()].map((key) => key.intervalMs)).toEqual([MIN, MIN, MIN]);
    expect(separate.warnings).toEqual([]);
  });

  it('gives each key the smallest maxAgeMs of the widgets that use it, also in a many slot', () => {
    const deps = { registry, providers, quotaOf: () => ({}), minIntervalMs: MIN_INTERVAL_MS };
    const plan = planKeys(
      [dashboard(instance('price', binding('BTC')), instance('list', [binding('ETH'), binding('BTC')]), instance('fast', binding('BTC')), instance('missing-widget', binding('ETH')))],
      deps,
    );
    expect(new Map([...plan.keys].map(([key, planned]) => [key, planned.maxAgeMs]))).toEqual(
      new Map([
        [snapshotKey(marketQuote, binding('BTC')), MIN],
        [snapshotKey(marketQuote, binding('ETH')), 5 * MIN],
      ]),
    );
  });

  it('has no key for an unbound binding or a provider that the catalog does not have', () => {
    const deps = { registry, providers, quotaOf: () => ({}), minIntervalMs: MIN_INTERVAL_MS };
    const gone: Binding = { providerId: 'gone' as ProviderId, query: { symbol: 'SOL' } };
    expect(planKeys([dashboard(instance('price', null), instance('fast', gone))], deps).keys.size).toBe(0);
  });

  it('counts the keys of the quota dashboards in the quota, but plans only the keys of the given dashboards', () => {
    const deps = { registry, providers, quotaOf: () => ({ perMinute: 1 }), minIntervalMs: MIN_INTERVAL_MS };
    const active = dashboard(instance('fast', binding('A')));
    const inactive = dashboard(instance('fast', binding('B')), instance('fast', binding('C')));
    const plan = planKeys([active], deps, [active, inactive]);
    expect([...plan.keys.keys()]).toEqual([snapshotKey(marketQuote, binding('A'))]);
    expect(plan.keys.get(snapshotKey(marketQuote, binding('A')))?.intervalMs).toBe(3 * MIN);
  });
});
