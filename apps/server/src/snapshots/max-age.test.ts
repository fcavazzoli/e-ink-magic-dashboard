import { marketQuote, snapshotKey } from '@magicdashboard/capabilities';
import type { ProviderCatalog } from '@magicdashboard/core';
import { defineWidget, slot, z, type AnyWidget, type WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Binding, Dashboard, ProviderId, WidgetInstance } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { smallestMaxAgeByKey } from './max-age.js';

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

const widgets = [widget('slow', 15 * 60_000), widget('fast', 60_000), widget('list', 5 * 60_000, true)];
const registry: WidgetRegistry = { get: (type) => widgets.find((item) => item.id === type), list: () => widgets };
const providers: ProviderCatalog = { provides: (providerId) => providerId === 'coingecko' };

const btc: Binding = { providerId: 'coingecko' as ProviderId, query: { symbol: 'BTC' } };
const eth: Binding = { providerId: 'coingecko' as ProviderId, query: { symbol: 'ETH' } };
const unknownProvider: Binding = { providerId: 'gone' as ProviderId, query: { symbol: 'SOL' } };

let next = 0;
const instance = (widgetType: string, bindings: WidgetInstance['bindings']): WidgetInstance =>
  ({
    instanceId: `i${next++}`,
    widgetType,
    widgetVersion: 1,
    layout: { x: 0, y: 0, w: 100, h: 100, zIndex: 0 },
    config: {},
    bindings,
  }) as WidgetInstance;
const dashboard = (...items: WidgetInstance[]): Dashboard =>
  ({ schemaVersion: 1, id: `d${next++}`, name: 'Test', canvas: { width: 800, height: 480, background: 'bg' }, widgets: items, updatedAt: '2026-12-05T10:00:00.000Z' }) as Dashboard;

describe('smallestMaxAgeByKey', () => {
  it('gives the smallest maxAgeMs of the widgets that use each key, in all the given dashboards', () => {
    const result = smallestMaxAgeByKey(
      [
        dashboard(instance('slow', { quote: btc }), instance('list', { quote: [eth, btc] })),
        dashboard(instance('fast', { quote: btc }), instance('missing-widget', { quote: eth })),
      ],
      { registry, providers },
    );
    expect(result).toEqual(
      new Map([
        [snapshotKey(marketQuote, btc), 60_000],
        [snapshotKey(marketQuote, eth), 5 * 60_000],
      ]),
    );
  });

  it('has no entry for an unbound binding or a provider that the catalog does not have', () => {
    const result = smallestMaxAgeByKey([dashboard(instance('slow', { quote: null }), instance('fast', { quote: unknownProvider }))], {
      registry,
      providers,
    });
    expect(result.size).toBe(0);
  });
});
