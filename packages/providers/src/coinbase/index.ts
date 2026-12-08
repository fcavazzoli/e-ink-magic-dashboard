import { marketQuote } from '@magicdashboard/capabilities';
import { defineProvider, fetcher, ProviderError, z, type Http, type HttpResponse } from '@magicdashboard/sdk/provider';
import { manifest } from './manifest.js';

// The runtime of the `coinbase` provider (card 2.8, ADR-0019 "Implementation defaults",
// all [PROPOSED]). Server only. It uses only the `http` that it receives and only the host of its
// manifest. The SDK applies the timeout, the retries, the quota and the error codes of 401, 429
// and 5xx: this file does not do them again.
//
// One run = three candles calls with no `start` and no `end`, so the URLs are the same at each
// refresh: (A) granularity 300 (price, 1h and 24h changes, 24h history), (B) granularity 3600
// (7d change and history) and (C) granularity 21600 (30d change and history) [PROPOSED, ADR-0024].
// Coinbase gives at most 300 candles in one call: 25 h, 12.5 days and 75 days.
// The reference time `T` is the `Date` header of (A) minus its `Age` header: the clock of
// Coinbase, not the clock of the Pi (AGENTS.md rule 13). The responses come through a CDN
// (`max-age=300`): on a cache hit, `Date` is the current time and `Age` is the age of the body. A candle is found by its `time`, never by its position: Coinbase leaves
// out an interval with no trades (observed on SHIB-USD, 2026-12-07).

const BASE_URL = 'https://api.exchange.coinbase.com';

/** The granularity of call (A), in s. */
export const FINE_GRANULARITY_S = 300;
/** The granularity of call (B), in s. */
export const COARSE_GRANULARITY_S = 3_600;
/** The granularity of call (C), in s. */
export const MONTH_GRANULARITY_S = 21_600;
/** The number of steps of the history of each window: one value each 30 min, 3 h and 6 h. */
export const HISTORY_STEPS = { '24h': 48, '7d': 56, '30d': 120 } as const;
/** The newest candle of (A) must end at most this long before `T`, else `no_recent_data`. */
export const RECENT_LIMIT_S = 15 * 60;

const HOUR_S = 3_600;

/**
 * Coinbase answers HTTP 400 to a request with no `User-Agent` when the CDN does not have the
 * response (observed 2026-12-07); the `http` of the server sends none. A fixed product name, no
 * version and no data of the device.
 */
export const USER_AGENT = 'magicdashboard';

/** One candle: `[time, low, high, open, close, volume]`, `time` in s, it covers `[time, time + granularity)`. */
const candlesSchema = z.array(
  z.tuple([z.number().int(), z.number(), z.number(), z.number(), z.number().positive().finite(), z.number()]),
);
type Candle = z.output<typeof candlesSchema>[number];

const timeOf = (candle: Candle): number => candle[0];
const closeOf = (candle: Candle): number => candle[4];

/** The candle with the largest `time` that ends at or before `limit` (s), if there is one. */
const lastEndingBy = (candles: readonly Candle[], granularity: number, limit: number): Candle | undefined => {
  let best: Candle | undefined;
  for (const candle of candles) {
    if (timeOf(candle) + granularity <= limit && (best === undefined || timeOf(candle) > timeOf(best))) best = candle;
  }
  return best;
};

/** The candle with the largest `time`, if there is one. */
const newestOf = (candles: readonly Candle[]): Candle | undefined =>
  candles.reduce<Candle | undefined>((best, candle) => (best === undefined || timeOf(candle) > timeOf(best) ? candle : best), undefined);

/**
 * The reference time `T` (s): the `Date` header minus the `Age` header (seconds; no `Age`, or
 * one that is not a number of seconds, is 0). No `Date` header, or one that is not a date → `schema`.
 */
const referenceTimeOf = (response: HttpResponse): number => {
  const header = response.headers.date;
  const ms = header === undefined ? Number.NaN : Date.parse(header);
  if (Number.isNaN(ms)) throw new ProviderError('schema', 'The response has no valid Date header.');
  const age = response.headers.age?.trim();
  const ageS = age !== undefined && /^\d+$/.test(age) ? Number(age) : 0;
  return Math.floor(ms / 1000) - ageS;
};

const candlesOf = async (response: HttpResponse): Promise<Candle[]> => {
  let body: unknown;
  try {
    body = await response.json();
  } catch (cause) {
    throw new ProviderError('schema', 'The candles are not JSON.', { cause });
  }
  const parsed = candlesSchema.safeParse(body);
  if (!parsed.success) throw new ProviderError('schema', 'The candles do not have the expected shape.');
  return parsed.data;
};

const getCandles = (http: Http, product: string, granularity: number): Promise<HttpResponse> =>
  http.get(`${BASE_URL}/products/${encodeURIComponent(product)}/candles`, { query: { granularity }, headers: { 'user-agent': USER_AGENT } });

/**
 * The candles of (B) or (C), or `undefined` when the call fails: (B) and (C) give only the 7d and
 * the 30d windows, so a failure (a 5xx, a timeout, no quota unit, a body that is not valid) leaves
 * out those windows and keeps the price of (A). A retry of the run would also repeat (A) and use
 * more quota.
 */
const optionalCandles = async (http: Http, product: string, granularity: number): Promise<Candle[] | undefined> => {
  try {
    return await candlesOf(await getCandles(http, product, granularity));
  } catch (error) {
    if (error instanceof ProviderError) return undefined;
    throw error;
  }
};

/** The percent change from the close of the candle that ends at or before `T − windowS`; `undefined` with no such candle. */
const changeOf = (price: number, candles: readonly Candle[], granularity: number, t: number, windowS: number): number | undefined => {
  const reference = lastEndingBy(candles, granularity, t - windowS);
  return reference === undefined ? undefined : (price / closeOf(reference) - 1) * 100;
};

/**
 * The history of a window: the close of the candle that ends at or before each of `steps` equal
 * steps back from `T`, oldest first, then `price`. `undefined` when the oldest step has no candle
 * (a pair with a shorter history): a series with a gap at the start would not have equal steps.
 */
const historyOf = (price: number, candles: readonly Candle[], granularity: number, t: number, windowS: number, steps: number): number[] | undefined => {
  const values: number[] = [];
  for (let k = steps; k >= 1; k--) {
    const candle = lastEndingBy(candles, granularity, t - Math.round((k * windowS) / steps));
    if (candle === undefined) return undefined;
    values.push(closeOf(candle));
  }
  values.push(price);
  return values;
};

export default defineProvider(manifest, {
  fetch: {
    [marketQuote.id]: fetcher(marketQuote, async ({ query, http }) => {
      const product = `${query.symbol}-${query.currency}`;

      const fine = await getCandles(http, product, FINE_GRANULARITY_S);
      const t = referenceTimeOf(fine);
      const fineCandles = await candlesOf(fine);
      // The newest candle can be the interval in progress: its close is the last trade so far.
      const newest = newestOf(fineCandles);
      if (newest === undefined || timeOf(newest) + FINE_GRANULARITY_S < t - RECENT_LIMIT_S) {
        // No old price as `ok`: the store keeps the last valid data and shows it as stale.
        throw new ProviderError('no_recent_data', `No trade of ${product} in the last 15 min.`);
      }
      const price = closeOf(newest);

      // (B) and (C) only after (A) passed: a 404 or an old pair does not use more units of the quota.
      const coarseCandles = await optionalCandles(http, product, COARSE_GRANULARITY_S);
      const monthCandles = await optionalCandles(http, product, MONTH_GRANULARITY_S);

      const windows = [
        { name: '24h', candles: fineCandles, granularity: FINE_GRANULARITY_S, windowS: 24 * HOUR_S },
        { name: '7d', candles: coarseCandles, granularity: COARSE_GRANULARITY_S, windowS: 7 * 24 * HOUR_S },
        { name: '30d', candles: monthCandles, granularity: MONTH_GRANULARITY_S, windowS: 30 * 24 * HOUR_S },
      ] as const;

      const change: { '1h'?: number; '24h'?: number; '7d'?: number; '30d'?: number } = {};
      const history: { '24h'?: number[]; '7d'?: number[]; '30d'?: number[] } = {};
      const oneHour = changeOf(price, fineCandles, FINE_GRANULARITY_S, t, HOUR_S);
      if (oneHour !== undefined) change['1h'] = oneHour;
      for (const { name, candles, granularity, windowS } of windows) {
        if (candles === undefined) continue;
        const value = changeOf(price, candles, granularity, t, windowS);
        if (value !== undefined) change[name] = value;
        const values = historyOf(price, candles, granularity, t, windowS, HISTORY_STEPS[name]);
        if (values !== undefined) history[name] = values;
      }

      return {
        symbol: query.symbol,
        price,
        currency: query.currency,
        change,
        ...(Object.keys(history).length === 0 ? {} : { history }),
      };
    }),
  },
  // Coinbase answers 404 for a pair that it does not trade (for example BTC-ARS). The SDK
  // `codeForStatus` does not change: for another service a 404 does not always mean that.
  mapError: (response) => (response.status === 404 ? new ProviderError('not_supported', 'Coinbase does not trade this pair.', { status: 404 }) : undefined),
});
