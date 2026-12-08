import { z } from 'zod';
import { imageRefSchema } from '@magicdashboard/types';
import { defineCapability } from './capability.js';

// Price of an asset in a currency (RFP §7.3). The time of the data is `observedAt` of the snapshot.
// Additions [PROPOSED, ADR-0024, waits for the review of the maintainer]: the `30d` window of
// `change` and the optional `history` (the prices of each window, for a chart). Both are
// optional: an older provider and older data stay valid.

/** The windows of `change` and of `history`. */
export const quoteWindows = ['1h', '24h', '7d', '30d'] as const;

/** The prices of one window: at least 2, oldest first, at equal steps; the last is the price now. */
const series = z.array(z.number().positive().finite()).min(2).max(200);
export const marketQuote = defineCapability({
  id: 'market.quote',
  query: z.object({
    symbol: z
      .string()
      .regex(/^[A-Z0-9]{1,10}$/)
      .describe('Ticker in capital letters (BTC, ETH).'),
    currency: z
      .string()
      .regex(/^[A-Z]{3,5}$/)
      .default('USD')
      .describe('ISO 4217 or ticker (USD, EUR, BTC).'),
  }),
  data: z.object({
    symbol: z.string(),
    price: z.number(),
    currency: z.string(),
    change: z
      .object({ '1h': z.number(), '24h': z.number(), '7d': z.number(), '30d': z.number() })
      .partial()
      .describe('Percent change for each window. Each provider fills the windows that it has.'),
    history: z
      .object({ '24h': series, '7d': series, '30d': series })
      .partial()
      .optional()
      .describe(
        'The price at equal steps over each window, oldest first; the last value is the price now (2 to 200 values). For a chart. Each provider fills the windows that it has.',
      ),
    icon: imageRefSchema.optional(),
  }),
  examples: {
    full: {
      symbol: 'BTC',
      price: 97_250.5,
      currency: 'USD',
      change: { '1h': 0.42, '24h': -1.85, '7d': 6.3, '30d': 12.4 },
      history: {
        '24h': [99_080, 98_900, 99_310, 98_760, 98_420, 98_650, 98_120, 97_840, 98_030, 97_610, 97_380, 97_250.5],
        '7d': [91_490, 92_800, 92_150, 93_900, 95_200, 94_700, 96_400, 98_100, 97_300, 99_080, 98_200, 97_250.5],
        '30d': [86_520, 84_900, 87_300, 89_800, 88_100, 90_600, 92_400, 91_490, 94_100, 96_800, 99_300, 97_250.5],
      },
      icon: { url: 'https://example.com/btc.png', w: 64, h: 64 },
    },
    minimal: { symbol: 'BTC', price: 97_250.5, currency: 'USD', change: {} },
    query: { symbol: 'BTC', currency: 'USD' },
    // The asset and the currency of the query; the numbers stay those of the example. The icon
    // is the icon of BTC: a different asset has none.
    forQuery: (example, query) => {
      if (query.symbol === example.symbol) return { ...example, currency: query.currency };
      const other = { ...example, symbol: query.symbol, currency: query.currency };
      delete other.icon;
      return other;
    },
  },
});
