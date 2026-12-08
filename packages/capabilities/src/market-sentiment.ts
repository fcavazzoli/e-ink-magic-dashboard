import { z } from 'zod';
import { defineCapability } from './capability.js';

// The `market.sentiment` capability [PROPOSED, ADR-0025]. NOT APPROVED: a new capability waits for
// the review of the maintainer (AGENTS.md). A sentiment index of a market from 0 (extreme fear) to
// 100 (extreme greed), for example the "Crypto Fear & Greed Index". The data has the number and a
// fixed band, not the text of the service: the widget writes the band in the language of the
// device. `source` is the name of the service: the terms of a service can require that the
// widget shows it next to the value (alternative.me does), so each widget of this capability
// shows it.

/** The bands of the index, from the lowest values to the highest. */
export const sentimentBands = ['extreme-fear', 'fear', 'neutral', 'greed', 'extreme-greed'] as const;

/** The value of each day: 0 to 100. */
const indexValue = z.number().int().min(0).max(100);

export const marketSentiment = defineCapability({
  id: 'market.sentiment',
  query: z.object({}),
  data: z.object({
    value: indexValue.describe('The index now, from 0 (extreme fear) to 100 (extreme greed).'),
    band: z.enum(sentimentBands).describe('The band of the value, as the service classifies it.'),
    source: z.string().min(1).max(40).describe('The name of the service that gives the index. The widget shows it next to the value.'),
    history: z
      .array(indexValue)
      .min(2)
      .max(60)
      .optional()
      .describe('The value of each day, oldest first; the last value is the value now (2 to 60 days). For a chart.'),
  }),
  examples: {
    full: { value: 28, band: 'fear', source: 'alternative.me', history: [52, 55, 61, 58, 49, 44, 47, 40, 35, 38, 33, 30, 26, 24, 31, 28] },
    minimal: { value: 28, band: 'fear', source: 'alternative.me' },
  },
});
