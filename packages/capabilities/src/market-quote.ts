import { z } from 'zod';
import { imageRefSchema } from '@magicdashboard/types';
import { defineCapability } from './capability.js';

// Price of an asset in a currency (RFP §7.3). The time of the data is `observedAt` of the snapshot.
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
      .object({ '1h': z.number(), '24h': z.number(), '7d': z.number() })
      .partial()
      .describe('Percent change for each window. Each provider fills the windows that it has.'),
    icon: imageRefSchema.optional(),
  }),
  examples: {
    full: {
      symbol: 'BTC',
      price: 97_250.5,
      currency: 'USD',
      change: { '1h': 0.42, '24h': -1.85, '7d': 6.3 },
      icon: { url: 'https://assets.coingecko.com/coins/images/1/large/bitcoin.png', w: 64, h: 64 },
    },
    minimal: { symbol: 'BTC', price: 97_250.5, currency: 'USD', change: {} },
    query: { symbol: 'BTC', currency: 'USD' },
  },
});
