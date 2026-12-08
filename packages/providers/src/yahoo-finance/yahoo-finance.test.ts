import { describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { testProvider } from '@magicdashboard/plugin-testing';
import { runProvider, type HttpClient, type HttpResponse, type Timers } from '@magicdashboard/sdk/provider';
import provider, { tickerOf } from './index.js';

// The `yahoo-finance` provider [PROPOSED, ADR-0027]. The kit cases replay the responses that
// `pnpm record yahoo-finance` recorded from the real service on 2026-12-08 (S&P 500, EUR in USD
// and gold, after the close of the US market). The other tests give the provider hand-made
// charts through a stub client, to check the rules of ADR-0027 at their limits.

describe('yahoo-finance with the provider kit', () => {
  it('gives valid data from its recordings, normalizes 401, 429 and a timeout, and requests only its hosts', async () => {
    const report = await testProvider(provider, {
      cases: [
        { name: 'SPX-USD', capability: marketQuote, query: { symbol: 'SPX', currency: 'USD' }, recording: 'market-quote.jsonl' },
        { name: 'EUR-USD', capability: marketQuote, query: { symbol: 'EUR', currency: 'USD' }, recording: 'market-quote-eur.jsonl' },
        { name: 'XAU-USD', capability: marketQuote, query: { symbol: 'XAU', currency: 'USD' }, recording: 'market-quote-xau.jsonl' },
      ],
    });
    expect(report.problems).toEqual([]);
    expect(report.cases.map((c) => c.requests)).toEqual([1, 1, 1]);
  });
});

/** 2026-12-07 (a Monday) 16:00 UTC, in s. */
const T = Date.UTC(2026, 11, 7, 16) / 1000;
const HOUR = 3_600;

const response = (status: number, body: unknown): HttpResponse => ({
  status,
  headers: {},
  text: async () => JSON.stringify(body),
  json: async () => body,
  bytes: async () => new Uint8Array(),
});

/** A chart of hourly bars at `times` with the closes `closes`, the last trade at `t` and the price `price`. */
const chart = (o: { currency?: string | null; price?: number; t?: number; times: number[]; closes: (number | null)[] }) => ({
  chart: {
    result: [
      {
        meta: { currency: o.currency === undefined ? 'USD' : o.currency, regularMarketPrice: o.price, regularMarketTime: o.t },
        timestamp: o.times,
        indicators: { quote: [{ close: o.closes }] },
      },
    ],
    error: null,
  },
});

/** A client that answers each request with `answer`, and keeps the requested URLs. */
const stubClient = (answer: HttpResponse) => {
  const urls: string[] = [];
  const client: HttpClient = {
    request: async (url, init) => {
      urls.push(`${url}?${Object.entries(init.query ?? {}).map(([k, v]) => `${k}=${String(v)}`).join('&')}`);
      return answer;
    },
  };
  return { client, urls };
};

const noTimers: Timers = { after: () => () => {} };
const run = (client: HttpClient, query: unknown) => runProvider(provider, marketQuote, { query, config: {}, http: client, timers: noTimers });

/** Hourly bars over 40 days to `T`, with the close `close(time)`. */
const hourly = (close: (time: number) => number | null) => {
  const times = Array.from({ length: 40 * 24 + 1 }, (_, k) => T - (40 * 24 - k) * HOUR);
  return { times, closes: times.map(close) };
};

describe('yahoo-finance symbols', () => {
  it('maps a currency priced in another currency to a pair, a short name to its index or future, and any other symbol to itself', () => {
    expect(tickerOf('EUR', 'USD')).toBe('EURUSD=X');
    expect(tickerOf('USD', 'ARS')).toBe('USDARS=X');
    expect(tickerOf('SPX', 'USD')).toBe('^GSPC');
    expect(tickerOf('XAU', 'USD')).toBe('GC=F');
    expect(tickerOf('AAPL', 'USD')).toBe('AAPL');
    // On Yahoo, `BTC` alone is an exchange-traded fund: the symbol of the query is the crypto asset.
    expect(tickerOf('BTC', 'USD')).toBe('BTC-USD');
  });

  it('requests the ticker of Yahoo, and gives the symbol of the query in the data', async () => {
    const { client, urls } = stubClient(response(200, chart({ price: 100, t: T, ...hourly(() => 100) })));
    const result = await run(client, { symbol: 'XAU', currency: 'USD' });
    expect(urls).toEqual(['https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?range=3mo&interval=60m']);
    expect(result).toMatchObject({ ok: true, data: { symbol: 'XAU', currency: 'USD', price: 100 } });
  });

  it('refuses an instrument in a different currency than the query, also a sub-unit (GBp): it never shows a wrong currency', async () => {
    for (const currency of ['GBP', 'GBp', null]) {
      const { client } = stubClient(response(200, chart({ currency, price: 100, t: T, ...hourly(() => 100) })));
      expect(await run(client, { symbol: 'FTSE', currency: 'USD' })).toEqual({ ok: false, error: { code: 'not_supported', message: expect.any(String) } });
    }
  });

  it('gives not_supported for a ticker that Yahoo does not have (404, or a result of null), and never its text', async () => {
    const notFound = { chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } } };
    for (const answer of [response(404, notFound), response(200, notFound)]) {
      const result = await run(stubClient(answer).client, { symbol: 'AL30', currency: 'USD' });
      expect(result).toEqual({ ok: false, error: { code: 'not_supported', message: expect.any(String) } });
      expect(JSON.stringify(result)).not.toContain('delisted');
    }
  });
});

describe('yahoo-finance price, changes and history', () => {
  it('measures each window back from the last trade, with the close of the bar that contains that time', async () => {
    // The close of each bar is its number of hours before T: 1 h → 1, 24 h → 24.
    const { client } = stubClient(response(200, chart({ price: 200, t: T, ...hourly((time) => (T - time) / HOUR || 200) })));
    const result = await run(client, { symbol: 'AAPL', currency: 'USD' });
    if (!result.ok) throw new Error('expected data');
    const pct = (reference: number) => (200 / reference - 1) * 100;
    expect(result.data.change).toEqual({ '1h': pct(1), '24h': pct(24), '7d': pct(168), '30d': pct(720) });
    expect(result.data.history?.['24h']).toHaveLength(25);
    expect(result.data.history?.['24h']?.at(-1)).toBe(200);
    expect(result.data.history?.['30d']).toHaveLength(121);
  });

  it('a closed market: the windows end at the last trade, not at the time of the request', async () => {
    // The last trade was on Friday at 21:00 UTC; the bars stop there.
    const friday = T - 3 * 24 * HOUR + 5 * HOUR;
    const times = Array.from({ length: 40 * 24 }, (_, k) => friday - (40 * 24 - 1 - k) * HOUR);
    const closes = times.map((time) => (time === friday - 24 * HOUR ? 50 : 100));
    const { client } = stubClient(response(200, chart({ price: 100, t: friday, times, closes })));
    const result = await run(client, { symbol: 'AAPL', currency: 'USD' });
    expect(result).toMatchObject({ ok: true, data: { change: { '24h': 100 } } });
  });

  it('leaves out the hours with no close, and a window that is longer than the history', async () => {
    // 10 days of bars; each second hour has no close.
    const times = Array.from({ length: 10 * 24 + 1 }, (_, k) => T - (10 * 24 - k) * HOUR);
    const closes = times.map((time, k) => (k % 2 === 1 ? null : 100 + (T - time) / HOUR));
    const { client } = stubClient(response(200, chart({ price: 100, t: T, times, closes })));
    const result = await run(client, { symbol: 'AAPL', currency: 'USD' });
    if (!result.ok) throw new Error('expected data');
    expect(result.data.change['30d']).toBeUndefined();
    expect(result.data.history?.['30d']).toBeUndefined();
    // 1 h before T has no close: the bar of 2 h before (close 102) contains that time.
    expect(result.data.change['1h']).toBeCloseTo((100 / 102 - 1) * 100);
    expect(result.data.history?.['7d']?.every((value) => value > 0)).toBe(true);
  });

  it('gives no_recent_data when the chart has no price and no bar', async () => {
    const { client } = stubClient(response(200, chart({ times: [], closes: [] })));
    expect(await run(client, { symbol: 'AAPL', currency: 'USD' })).toEqual({ ok: false, error: { code: 'no_recent_data', message: expect.any(String) } });
  });
});
