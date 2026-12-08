import { marketQuote } from '@magicdashboard/capabilities';
import { defineProvider, fetcher, ProviderError, z, type HttpResponse } from '@magicdashboard/sdk/provider';
import { manifest } from './manifest.js';

// The runtime of the `yahoo-finance` provider [PROPOSED, ADR-0027]. Server only. It uses only the
// `http` that it receives and only the host of its manifest. The SDK applies the timeout, the
// retries, the quota and the error codes of 401, 429 and 5xx: this file does not do them again.
//
// One run = one request: `GET /v8/finance/chart/<ticker>?range=3mo&interval=60m` (hourly bars of
// 3 months). The URL is the same for a query at each refresh, so `testProvider` replays the recording.
//
// The query of `market.quote` permits only `[A-Z0-9]{1,10}`, so the provider maps a symbol to the
// ticker of Yahoo (the data keeps the symbol of the query):
// - a currency of `CURRENCIES` priced in another currency → the pair (`EUR` in `USD` → `EURUSD=X`);
// - a crypto asset of `CRYPTO` → its pair (`BTC` in `USD` → `BTC-USD`). On Yahoo the ticker `BTC`
//   alone is an exchange-traded fund, not bitcoin;
// - a name of `ALIASES` → its index or its futures contract (`SPX` → `^GSPC`, `XAU` → `GC=F`);
// - any other symbol → the same ticker (`AAPL`, `TLT`, `MSFT`).
// The currency of the instrument must be the currency of the query, else `not_supported`: the
// provider never converts a price, and never shows a price in a wrong currency.
//
// The reference time `T` is `regularMarketTime` (the last trade), not the clock of the Pi
// (AGENTS.md rule 13). So the windows of a market that is closed (a night, a weekend) end at its
// last trade, and the "24h" change of a stock on a Monday compares with the close of Friday. The
// price at a time is the close of the hourly bar that contains that time: at most one bar of
// difference. A time with no bar (a closed market) takes the last bar before it, so the history
// is flat where the market was closed.

const CHART_URL = 'https://query1.finance.yahoo.com/v8/finance/chart';

/**
 * Yahoo answers with no `User-Agent` and with this one (observed 2026-12-08). A fixed product name,
 * no version and no data of the device, as the `coinbase` provider.
 */
export const USER_AGENT = 'magicdashboard';

/** The currencies that a symbol can name (ISO 4217). A ticker equal to one of these is read as the currency. */
export const CURRENCIES: ReadonlySet<string> = new Set([
  'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD', 'CNY', 'HKD', 'SGD', 'SEK', 'NOK', 'DKK',
  'MXN', 'BRL', 'ARS', 'CLP', 'COP', 'PEN', 'UYU', 'ZAR', 'INR', 'KRW', 'TRY', 'PLN', 'ILS',
]);

/** The crypto assets that a symbol can name. A ticker equal to one of these is read as the crypto asset. */
export const CRYPTO: ReadonlySet<string> = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'ADA', 'DOGE', 'LTC', 'USDT', 'USDC']);

/**
 * The short names of indexes and commodities [PROPOSED, ADR-0027]. A commodity is its front-month
 * futures contract: near the spot price, not equal to it. An index is in points; Yahoo gives the
 * currency of its market, so `SPX` in `USD` shows "$7,257.08".
 */
export const ALIASES: Readonly<Record<string, string>> = {
  SPX: '^GSPC', // S&P 500
  NDX: '^NDX', // Nasdaq 100
  COMP: '^IXIC', // Nasdaq Composite
  DJI: '^DJI', // Dow Jones Industrial Average
  RUT: '^RUT', // Russell 2000
  FTSE: '^FTSE', // FTSE 100 (GBP)
  DAX: '^GDAXI', // DAX (EUR)
  STOXX50E: '^STOXX50E', // Euro Stoxx 50 (EUR)
  N225: '^N225', // Nikkei 225 (JPY)
  MERV: '^MERV', // S&P Merval (ARS)
  BVSP: '^BVSP', // Bovespa (BRL)
  XAU: 'GC=F', // gold
  XAG: 'SI=F', // silver
  XPT: 'PL=F', // platinum
  WTI: 'CL=F', // crude oil WTI
  BRENT: 'BZ=F', // crude oil Brent
  NATGAS: 'NG=F', // natural gas
  COPPER: 'HG=F', // copper
};

/** The ticker of Yahoo for a query. */
export const tickerOf = (symbol: string, currency: string): string => {
  if (CURRENCIES.has(symbol) && symbol !== currency) return `${symbol}${currency}=X`;
  if (CRYPTO.has(symbol)) return `${symbol}-${currency}`;
  return ALIASES[symbol] ?? symbol;
};

const HOUR_S = 3_600;
/** The number of steps of the history of each window: one value each hour, 3 h and 6 h. */
export const HISTORY_STEPS = { '24h': 24, '7d': 56, '30d': 120 } as const;
const WINDOWS_S = { '1h': HOUR_S, '24h': 24 * HOUR_S, '7d': 7 * 24 * HOUR_S, '30d': 30 * 24 * HOUR_S } as const;

/** The part of the response that the provider reads (observed with `pnpm record yahoo-finance`, 2026-12-08). */
const responseSchema = z.object({
  chart: z.object({
    result: z
      .array(
        z.object({
          meta: z.object({
            currency: z.string().nullable().optional(),
            regularMarketPrice: z.number().positive().finite().optional(),
            regularMarketTime: z.number().int().optional(),
          }),
          timestamp: z.array(z.number().int()).optional(),
          indicators: z.object({ quote: z.array(z.object({ close: z.array(z.number().nullable()).optional() })) }),
        }),
      )
      .nullable(),
  }),
});
type Result = NonNullable<z.output<typeof responseSchema>['chart']['result']>[number];

const resultOf = async (response: HttpResponse): Promise<Result> => {
  let body: unknown;
  try {
    body = await response.json();
  } catch (cause) {
    throw new ProviderError('schema', 'The chart is not JSON.', { cause });
  }
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) throw new ProviderError('schema', 'The chart does not have the expected shape.');
  const result = parsed.data.chart.result?.[0];
  // Yahoo gives `result: null` and an `error` text for a ticker that it does not have. The text is not copied (AGENTS.md rule 9).
  if (result === undefined) throw new ProviderError('not_supported', 'Yahoo Finance has no chart for this symbol.');
  return result;
};

/** One hourly bar with a close: its start time (s) and its close. */
type Bar = { readonly time: number; readonly close: number };

/** The bars that have a close, in time order. Yahoo gives `null` for an hour with no trade. */
const barsOf = (result: Result): Bar[] => {
  const times = result.timestamp ?? [];
  const closes = result.indicators.quote[0]?.close ?? [];
  const bars: Bar[] = [];
  times.forEach((time, index) => {
    const close = closes[index];
    if (typeof close === 'number' && Number.isFinite(close) && close > 0) bars.push({ time, close });
  });
  return bars.sort((a, b) => a.time - b.time);
};

/** The close of the last bar that starts at or before `at` (the bar that contains `at`); `undefined` with no such bar. */
const closeAt = (bars: readonly Bar[], at: number): number | undefined => {
  let found: number | undefined;
  for (const bar of bars) {
    if (bar.time > at) break;
    found = bar.close;
  }
  return found;
};

/**
 * The history of a window: the close at each of `steps` equal steps back from `T`, oldest first,
 * then `price`. `undefined` when the oldest step has no bar (an instrument with a shorter history).
 */
const historyOf = (bars: readonly Bar[], price: number, t: number, windowS: number, steps: number): number[] | undefined => {
  const values: number[] = [];
  for (let k = steps; k >= 1; k--) {
    const value = closeAt(bars, t - Math.round((k * windowS) / steps));
    if (value === undefined) return undefined;
    values.push(value);
  }
  values.push(price);
  return values;
};

export default defineProvider(manifest, {
  fetch: {
    [marketQuote.id]: fetcher(marketQuote, async ({ query, http }) => {
      const ticker = tickerOf(query.symbol, query.currency);
      const response = await http.get(`${CHART_URL}/${encodeURIComponent(ticker)}`, {
        query: { range: '3mo', interval: '60m' },
        headers: { 'user-agent': USER_AGENT },
      });
      const result = await resultOf(response);
      // Yahoo writes some prices in a sub-unit (`GBp`: pence): only an exact match is the currency of the query.
      if (result.meta.currency !== query.currency) {
        throw new ProviderError('not_supported', `Yahoo Finance does not give ${query.symbol} in ${query.currency}.`);
      }
      const bars = barsOf(result);
      const last = bars[bars.length - 1];
      const price = result.meta.regularMarketPrice ?? last?.close;
      const t = result.meta.regularMarketTime ?? last?.time;
      if (price === undefined || t === undefined) throw new ProviderError('no_recent_data', `Yahoo Finance has no price of ${query.symbol}.`);

      const change: { '1h'?: number; '24h'?: number; '7d'?: number; '30d'?: number } = {};
      for (const name of ['1h', '24h', '7d', '30d'] as const) {
        const reference = closeAt(bars, t - WINDOWS_S[name]);
        if (reference !== undefined) change[name] = (price / reference - 1) * 100;
      }
      const history: { '24h'?: number[]; '7d'?: number[]; '30d'?: number[] } = {};
      for (const name of ['24h', '7d', '30d'] as const) {
        const values = historyOf(bars, price, t, WINDOWS_S[name], HISTORY_STEPS[name]);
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
  // Yahoo answers 404 for a ticker that it does not have. The SDK `codeForStatus` does not change:
  // for another service a 404 does not always mean that.
  mapError: (response) => (response.status === 404 ? new ProviderError('not_supported', 'Yahoo Finance has no chart for this symbol.', { status: 404 }) : undefined),
});
