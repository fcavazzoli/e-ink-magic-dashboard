import { marketQuote } from '@magicdashboard/capabilities';
import { defineWidget, slot, z, type AnyWidget, type WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { CapabilityId, Ctx, Dashboard, ProviderId, WidgetInstance } from '@magicdashboard/types';
import type { ProviderCatalog } from './dashboard/read.js';

// Fixtures of the core tests. Not exported by the package. The test registry does not import
// `@magicdashboard/widgets`: core gets its registry injected.

const empty = () => ({ type: 'div', props: { style: { display: 'flex' } }, key: null });

/** One quote, data valid for 15 min, one config field with a default. */
export const quoteWidget = defineWidget({
  id: 'quote',
  version: 2,
  name: { es: 'Cotización', en: 'Quote' },
  data: { quote: slot(marketQuote) },
  config: z.object({ decimals: z.number().int().min(0).max(4).default(2) }),
  size: { min: { w: 100, h: 50 }, default: { w: 200, h: 100 }, max: { w: 400, h: 240 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  render: empty,
}) as unknown as AnyWidget;

/** The same capability, but data valid for only 1 min. */
export const tickerWidget = defineWidget({
  id: 'ticker',
  version: 1,
  name: { es: 'Ticker', en: 'Ticker' },
  data: { quote: slot(marketQuote) },
  config: z.object({}),
  size: { min: { w: 50, h: 50 }, default: { w: 100, h: 50 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 60_000 },
  render: empty,
}) as unknown as AnyWidget;

/** A list of at most 2 quotes. */
export const watchlistWidget = defineWidget({
  id: 'watchlist',
  version: 1,
  name: { es: 'Lista', en: 'Watchlist' },
  data: { quotes: slot(marketQuote, { many: true, max: 2 }) },
  config: z.object({}),
  size: { min: { w: 50, h: 50 }, default: { w: 100, h: 100 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  render: empty,
}) as unknown as AnyWidget;

export const registry: WidgetRegistry = {
  get: (type) => [quoteWidget, tickerWidget, watchlistWidget].find((widget) => widget.id === type),
  list: () => [quoteWidget, tickerWidget, watchlistWidget],
};

/** A catalog from a list of `provider → capabilities`, as the composition root makes it. */
export const catalogOf = (entries: Record<string, readonly string[]>): ProviderCatalog => ({
  provides: (providerId: ProviderId, capabilityId: CapabilityId) => entries[providerId]?.includes(capabilityId) ?? false,
});

/** The catalog of the tests: the mock provider of `market.quote` and one real provider. */
export const providers = catalogOf({ 'mock:market.quote': ['market.quote'], coingecko: ['market.quote'] });

export const ctx: Ctx = { now: new Date('2026-12-04T12:00:00Z'), locale: 'en-US', timeZone: 'UTC' };

export const btc = { providerId: 'coingecko' as ProviderId, query: { symbol: 'BTC' } };

/** A valid `quote` instance; `patch` replaces top-level fields. */
export const quoteInstance = (patch: Partial<WidgetInstance> = {}): WidgetInstance =>
  ({
    instanceId: 'q1',
    widgetType: 'quote',
    widgetVersion: 2,
    layout: { x: 0, y: 0, w: 200, h: 100, zIndex: 0 },
    config: { decimals: 2 },
    bindings: { quote: btc },
    ...patch,
  }) as WidgetInstance;

export const dashboardOf = (...widgets: WidgetInstance[]): Dashboard =>
  ({
    schemaVersion: 1,
    id: 'd1',
    name: 'Test',
    canvas: { width: 800, height: 480, background: 'bg' },
    widgets,
    updatedAt: '2026-12-04T12:00:00.000Z',
  }) as Dashboard;
