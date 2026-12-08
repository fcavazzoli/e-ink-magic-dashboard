import { describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { testProvider } from '@magicdashboard/plugin-testing';
import { runProvider, type HttpClient, type HttpResponse, type Timers } from '@magicdashboard/sdk/provider';
import provider from './index.js';

// The `coinbase` provider (card 2.8, ADR-0019). The kit case replays the responses that
// `pnpm record coinbase` recorded from the real service on 2026-12-07. The other tests give the
// provider hand-made candles through a stub client, to check the rules of ADR-0019 at their limits.

describe('coinbase with the provider kit', () => {
  it('gives valid data from its recording, normalizes 401, 429 and a timeout, and requests only its hosts', async () => {
    const report = await testProvider(provider, {
      cases: [{ name: 'BTC-USD', capability: marketQuote, query: { symbol: 'BTC', currency: 'USD' }, recording: 'market-quote.jsonl' }],
    });
    expect(report.problems).toEqual([]);
    expect(report.cases).toEqual([{ name: 'BTC-USD', requests: 3, errors: { '401': 'auth', '429': 'rate_limited', timeout: 'timeout' } }]);
  });
});

type Candle = [number, number, number, number, number, number];

/** 12:00:00 UTC, aligned on 5 min and on 1 h, in s. */
const T0 = Date.UTC(2026, 11, 7, 12) / 1000;
const httpDate = (seconds: number): string => new Date(seconds * 1000).toUTCString();

/** `count` candles, newest first, from `newest` back by `granularity`; the close of the k-th is `close(k)`. */
const candles = (newest: number, granularity: number, count: number, close: (k: number) => number): Candle[] =>
  Array.from({ length: count }, (_, k) => {
    const c = close(k);
    return [newest - k * granularity, c, c, c, c, 1];
  });

const response = (status: number, headers: Record<string, string>, body: unknown): HttpResponse => ({
  status,
  headers,
  text: async () => JSON.stringify(body),
  json: async () => body,
  bytes: async () => new Uint8Array(),
});

type Answer = { status?: number; date?: string | undefined; age?: string; body: unknown };

/** A client that answers each granularity with its own response, and keeps the requested URLs. */
const stubClient = (answers: { fine: Answer; coarse?: Answer; month?: Answer }) => {
  const urls: string[] = [];
  const userAgents: (string | undefined)[] = [];
  const answer = ({ status = 200, date, age, body }: Answer) =>
    response(status, { ...(date === undefined ? {} : { date }), ...(age === undefined ? {} : { age }) }, body);
  const client: HttpClient = {
    request: async (url, init) => {
      const full = `${url}?${Object.entries(init.query ?? {})
        .map(([k, v]) => `${k}=${String(v)}`)
        .join('&')}`;
      urls.push(full);
      userAgents.push(init.headers?.['user-agent']);
      if (full.endsWith('granularity=300')) return answer(answers.fine);
      if (full.endsWith('granularity=3600') && answers.coarse !== undefined) return answer(answers.coarse);
      if (full.endsWith('granularity=21600') && answers.month !== undefined) return answer(answers.month);
      throw new Error(`unexpected request ${full}`);
    },
  };
  return { client, urls, userAgents };
};

const noTimers: Timers = { after: () => () => {} };

const run = (client: HttpClient, query: unknown = { symbol: 'BTC', currency: 'USD' }) =>
  runProvider(provider, marketQuote, { query, config: {}, http: client, timers: noTimers });

const pct = (price: number, reference: number): number => (price / reference - 1) * 100;

describe('coinbase price and changes', () => {
  // T is 2 min after T0: the newest 5-min candle (time T0) is in progress.
  const t = T0 + 120;
  const fine = candles(T0, 300, 300, (k) => 100 + k);
  const coarse = candles(T0, 3600, 300, (k) => 1000 + k);
  const month = candles(T0, 21600, 300, (k) => 5000 + k);

  it('gives the close of the newest candle as the price, and measures each window from the Date header', async () => {
    const { client, urls, userAgents } = stubClient({
      fine: { date: httpDate(t), body: fine },
      coarse: { date: httpDate(t), body: coarse },
      month: { date: httpDate(t), body: month },
    });
    const result = await run(client);
    // 1h: the newest candle that ends at or before T − 1 h starts at T0 − 65 min (k = 13).
    // 24h: k = 289 (T0 − 24 h 5 min). 7d: the hourly candle that starts at T0 − 169 h (k = 169).
    // 30d: the 6-hour candle that starts at T0 − 121 × 6 h (k = 121).
    expect(result).toMatchObject({
      ok: true,
      data: { symbol: 'BTC', price: 100, currency: 'USD', change: { '1h': pct(100, 113), '24h': pct(100, 389), '7d': pct(100, 1169), '30d': pct(100, 5121) } },
    });
    expect(urls).toEqual([
      'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=300',
      'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=3600',
      'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=21600',
    ]);
    // Coinbase answers 400 with no User-Agent when its CDN does not have the response.
    expect(userAgents).toEqual(['magicdashboard', 'magicdashboard', 'magicdashboard']);
  });

  it('gives the history of each window at equal steps, oldest first, with the price now as the last value', async () => {
    const { client } = stubClient({ fine: { date: httpDate(t), body: fine }, coarse: { date: httpDate(t), body: coarse }, month: { date: httpDate(t), body: month } });
    const result = await run(client);
    // Step i back (i = N..1): 24h each 30 min (k = 6i + 1), 7d each 3 h (k = 3i + 1), 30d each 6 h (k = i + 1).
    const back = (n: number, close: (i: number) => number): number[] => [...Array.from({ length: n }, (_, j) => close(n - j)), 100];
    expect(result.ok && result.data.history).toEqual({
      '24h': back(48, (i) => 100 + 6 * i + 1),
      '7d': back(56, (i) => 1000 + 3 * i + 1),
      '30d': back(120, (i) => 5000 + i + 1),
    });
    // The first value of a history is the reference of the change of its window.
    expect(result.ok && result.data.history?.['7d']?.[0]).toBe(1169);
  });

  it('leaves out the history of a window whose oldest step has no candle, so a series never starts with a gap', async () => {
    const shortMonth = candles(T0, 21600, 60, (k) => 5000 + k);
    const { client } = stubClient({ fine: { date: httpDate(t), body: fine }, coarse: { date: httpDate(t), body: coarse }, month: { date: httpDate(t), body: shortMonth } });
    const result = await run(client);
    expect(result.ok && Object.keys(result.data.history ?? {})).toEqual(['24h', '7d']);
    expect(result.ok && result.data.change['30d']).toBeUndefined();
  });

  it('subtracts the Age of a cached response from its Date: the body is as old as the Age', async () => {
    // Date is T + 300 s, but the CDN kept the body for 300 s: the windows are measured from T.
    const { client } = stubClient({ fine: { date: httpDate(t + 300), age: '300', body: fine }, coarse: { date: httpDate(t + 300), age: '300', body: coarse } });
    const result = await run(client);
    expect(result.ok && result.data.change['1h']).toBe(pct(100, 113));
  });

  it('keeps the price, 1h and 24h when the hourly and the 6-hour calls fail, and leaves out only 7d and 30d', async () => {
    const down = { status: 503, date: httpDate(t), body: { message: 'down' } };
    const { client } = stubClient({ fine: { date: httpDate(t), body: fine }, coarse: down, month: down });
    const result = await run(client);
    expect(result).toMatchObject({
      ok: true,
      data: { symbol: 'BTC', price: 100, currency: 'USD', change: { '1h': pct(100, 113), '24h': pct(100, 389) } },
    });
    expect(result.ok && Object.keys(result.data.change)).toEqual(['1h', '24h']);
    expect(result.ok && Object.keys(result.data.history ?? {})).toEqual(['24h']);
  });

  it('finds the reference candle by its time, not by its position, when Coinbase leaves out intervals with no trades', async () => {
    // No trades from T0 − 100 min to T0 − 50 min: the last price before T − 1 h is the close of T0 − 105 min (k = 21).
    const withGap = fine.filter((_, k) => k < 10 || k > 20);
    const { client } = stubClient({ fine: { date: httpDate(t), body: withGap }, coarse: { date: httpDate(t), body: coarse } });
    const result = await run(client);
    expect(result.ok && result.data.change['1h']).toBe(pct(100, 121));
  });

  it('measures from the Date header, not from the newest candle: a later Date moves the reference candles', async () => {
    const later = t + 300;
    const { client } = stubClient({ fine: { date: httpDate(later), body: fine }, coarse: { date: httpDate(later), body: coarse } });
    const result = await run(client);
    expect(result.ok && result.data.change['1h']).toBe(pct(100, 112));
  });

  it('leaves out a window that has no candle old enough, and does not fail', async () => {
    const shortCoarse = candles(T0, 3600, 100, (k) => 1000 + k);
    const shortFine = candles(T0, 300, 20, (k) => 100 + k);
    const { client } = stubClient({ fine: { date: httpDate(t), body: shortFine }, coarse: { date: httpDate(t), body: shortCoarse } });
    expect(await run(client)).toEqual({ ok: true, data: { symbol: 'BTC', price: 100, currency: 'USD', change: { '1h': pct(100, 113) } } });
    // No window has a candle as old as its first step: no history.
  });
});

describe('coinbase errors', () => {
  it('measures the 15-min limit from Date minus Age', async () => {
    const newest = T0 - 1200;
    const t = newest + 300 + 900;
    const { client } = stubClient({ fine: { date: httpDate(t + 1), age: '0', body: candles(newest, 300, 50, () => 100) } });
    expect(await run(client)).toMatchObject({ ok: false, error: { code: 'no_recent_data' } });
    const cached = stubClient({ fine: { date: httpDate(t + 1), age: '1', body: candles(newest, 300, 50, () => 100) }, coarse: { date: httpDate(t + 1), body: [] } });
    expect(await run(cached.client)).toMatchObject({ ok: true });
  });

  it('a newest candle that ends exactly 15 min before T is still recent', async () => {
    const newest = T0 - 1200;
    const t = newest + 300 + 900;
    const { client } = stubClient({ fine: { date: httpDate(t), body: candles(newest, 300, 50, () => 100) }, coarse: { date: httpDate(t), body: [] } });
    expect(await run(client)).toMatchObject({ ok: true, data: { price: 100 } });
  });

  it('a pair with no trade in the last 15 min gives no_recent_data, not the old price as ok, and makes no second request', async () => {
    const newest = T0 - 1200;
    const t = newest + 300 + 900 + 1;
    const { client, urls } = stubClient({ fine: { date: httpDate(t), body: candles(newest, 300, 50, () => 100) } });
    expect(await run(client)).toEqual({ ok: false, error: { code: 'no_recent_data', message: 'The service has no recent data for this item.' } });
    expect(urls).toHaveLength(1);
  });

  it('no candles at all gives no_recent_data', async () => {
    const { client } = stubClient({ fine: { date: httpDate(T0), body: [] } });
    expect(await run(client)).toMatchObject({ ok: false, error: { code: 'no_recent_data' } });
  });

  it('a pair that Coinbase does not trade (HTTP 404) gives not_supported with its fixed text', async () => {
    // The body of the observed 404 of BTC-ARS (2026-12-07).
    const { client, urls } = stubClient({ fine: { status: 404, date: httpDate(T0), body: { message: 'NotFound' } } });
    expect(await run(client, { symbol: 'BTC', currency: 'ARS' })).toEqual({
      ok: false,
      error: { code: 'not_supported', message: 'The service does not have this item, for example a pair that it does not trade. (HTTP 404)' },
    });
    expect(urls).toEqual(['https://api.exchange.coinbase.com/products/BTC-ARS/candles?granularity=300']);
  });

  it('a response with no Date header, or a Date that is not a date, gives schema', async () => {
    const body = candles(T0, 300, 10, () => 100);
    expect(await run(stubClient({ fine: { date: undefined, body } }).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
    expect(await run(stubClient({ fine: { date: 'yesterday', body } }).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
  });

  it('candles that are not [time, low, high, open, close, volume] give schema', async () => {
    const date = httpDate(T0);
    expect(await run(stubClient({ fine: { date, body: { message: 'x' } } }).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
    expect(await run(stubClient({ fine: { date, body: [[T0, 1, 2, 3]] } }).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
    expect(await run(stubClient({ fine: { date, body: [[T0, 1, 2, 3, 0, 1]] } }).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
  });
});
