// Type tests: `pnpm turbo typecheck` (tsc) checks this file. Each `@ts-expect-error` line must
// fail to compile. The first test is the provider example of ADR-0011: it must compile.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { apiKey, defineProviderManifest, z } from '../manifest/index.js';
import { defineProvider, fetcher, ProviderError, type AnyProvider } from './index.js';

describe('provider types', () => {
  it('the example of ADR-0011 compiles, and fetcher types the query, the config and the data', () => {
    // packages/providers/src/coingecko/manifest.ts — no network code
    const manifest = defineProviderManifest({
      id: 'coingecko',
      name: { es: 'CoinGecko', en: 'CoinGecko' },
      auth: apiKey({ optional: true, in: 'header', name: 'x-cg-demo-api-key' }),
      configSchema: z.object({ plan: z.enum(['demo', 'pro']).default('demo') }),
      hosts: ['api.coingecko.com', 'assets.coingecko.com'],
      quota: { perMinute: 30, perMonth: 10_000 },
      provides: [marketQuote],
    });

    // packages/providers/src/coingecko/index.ts — server only
    const provider = defineProvider(manifest, {
      fetch: {
        [marketQuote.id]: fetcher(marketQuote, async ({ query, http, config }) => {
          expectTypeOf(config.plan).toEqualTypeOf<'demo' | 'pro'>();
          const res = await http.get('https://api.coingecko.com/api/v3/simple/price', {
            query: { ids: query.symbol.toLowerCase(), vs_currencies: query.currency.toLowerCase() },
          });
          const body = (await res.json()) as Record<string, Record<string, number>>;
          return { symbol: query.symbol, price: body[query.symbol]?.[query.currency] ?? Number.NaN, currency: query.currency, change: {} };
        }),
      },
      mapError: (res) => {
        if (res.status !== 429) return undefined;
        // Retry-After in seconds. An HTTP-date or no header → 60 s.
        const seconds = Number(res.headers['retry-after']);
        return ProviderError.fromStatus(429, { retryAfterMs: Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 60_000 });
      },
      testConnection: async ({ http }) => {
        await http.get('https://api.coingecko.com/api/v3/ping');
      },
    });

    const registry: AnyProvider[] = [provider];
    expect(registry).toHaveLength(1);
  });

  it('fetcher rejects data that is not the data of the capability', () => {
    // @ts-expect-error -- price must be a number
    fetcher(marketQuote, async ({ query }) => ({ symbol: query.symbol, price: '1', currency: query.currency, change: {} }));
    fetcher(marketQuote, async ({ query }) => {
      expectTypeOf(query.currency).toEqualTypeOf<string>();
      return { symbol: query.symbol, price: 1, currency: query.currency, change: {} };
    });
  });
});
