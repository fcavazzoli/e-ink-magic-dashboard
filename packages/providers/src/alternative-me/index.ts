import { marketSentiment, sentimentBands } from '@magicdashboard/capabilities';
import { defineProvider, fetcher, ProviderError, z, type HttpResponse } from '@magicdashboard/sdk/provider';
import { manifest } from './manifest.js';

// The runtime of the `alternative-me` provider [PROPOSED, ADR-0025]: the "Crypto Fear & Greed
// Index" of alternative.me (api.alternative.me/fng, no API key). Server only. It uses only the
// `http` that it receives and only the host of its manifest. The SDK applies the timeout, the
// retries, the quota and the error codes of 401, 429 and 5xx: this file does not do them again.
// One run = one request for the last `HISTORY_DAYS` days, so the URL is the same at each refresh
// and `testProvider` replays the recording.
//
// Terms of alternative.me (alternative.me/crypto/fear-and-greed-index, section "API", read on
// 2026-12-07): the data can be used, also commercially, only with the source next to the data.
// So `source` is always "alternative.me", and the widgets of `market.sentiment` show it.

const URL = 'https://api.alternative.me/fng/';
/** The days of the history: one month. */
export const HISTORY_DAYS = 30;
const SOURCE = 'alternative.me';
const USER_AGENT = 'magicdashboard';

type Band = (typeof sentimentBands)[number];

/** The classification texts of the service and their band. */
const bandOfLabel: Readonly<Record<string, Band>> = {
  'Extreme Fear': 'extreme-fear',
  Fear: 'fear',
  Neutral: 'neutral',
  Greed: 'greed',
  'Extreme Greed': 'extreme-greed',
};

/**
 * The band of a value when the service gives a text that is not in `bandOfLabel` [PROPOSED,
 * ADR-0025]: the limits that the values of the service show (24 is "Extreme Fear", 25 is "Fear",
 * 47 is "Neutral", 55 is "Greed", 76 is "Extreme Greed").
 */
export const bandOfValue = (value: number): Band =>
  value < 25 ? 'extreme-fear' : value < 47 ? 'fear' : value < 55 ? 'neutral' : value < 76 ? 'greed' : 'extreme-greed';

/** A whole number from 0 to 100, as the service writes it: a string of digits. */
const indexText = z
  .string()
  .regex(/^\d{1,3}$/)
  .transform(Number)
  .pipe(z.number().int().min(0).max(100));

/** The part of the response that the provider reads (observed on 2026-12-07; newest day first). */
const responseSchema = z.object({
  data: z.array(z.object({ value: indexText, value_classification: z.string() })).min(1),
  metadata: z.object({ error: z.string().nullable().optional() }).optional(),
});

const bodyOf = async (response: HttpResponse): Promise<z.output<typeof responseSchema>> => {
  let body: unknown;
  try {
    body = await response.json();
  } catch (cause) {
    throw new ProviderError('schema', 'The index is not JSON.', { cause });
  }
  const parsed = responseSchema.safeParse(body);
  // The service can answer 200 with an error text in `metadata.error`; the provider does not copy
  // that text into the error (AGENTS.md rule 9).
  if (!parsed.success) throw new ProviderError('schema', 'The index does not have the expected shape.');
  if (parsed.data.metadata?.error) throw new ProviderError('upstream', 'The service gave an error for the index.');
  return parsed.data;
};

export default defineProvider(manifest, {
  fetch: {
    [marketSentiment.id]: fetcher(marketSentiment, async ({ http }) => {
      const response = await http.get(URL, { query: { limit: HISTORY_DAYS }, headers: { 'user-agent': USER_AGENT } });
      const { data } = await bodyOf(response);
      const [today] = data as [(typeof data)[number], ...typeof data];
      const days = [...data].reverse().map((day) => day.value);
      return {
        value: today.value,
        band: bandOfLabel[today.value_classification] ?? bandOfValue(today.value),
        source: SOURCE,
        ...(days.length >= 2 ? { history: days } : {}),
      };
    }),
  },
});
