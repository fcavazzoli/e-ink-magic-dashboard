import { describe, expect, it } from 'vitest';
import { marketQuote, weatherCurrent } from '@magicdashboard/capabilities';
import { defineProviderManifest, mockManifests, noAuth } from '../manifest/index.js';
import {
  defineProvider,
  mockProviders,
  ProviderError,
  runProvider,
  z,
  type AbortSignalLike,
  type FetchHandler,
  type HttpClient,
  type HttpResponse,
  type MapError,
  type Timers,
} from './index.js';

/** Timers that move only when the test calls `advance`: no real wait. */
const fakeTimers = () => {
  let now = 0;
  let pending: { at: number; callback: () => void }[] = [];
  const timers: Timers = {
    after(ms, callback) {
      const timer = { at: now + ms, callback };
      pending.push(timer);
      return () => {
        pending = pending.filter((item) => item !== timer);
      };
    },
  };
  const advance = (ms: number) => {
    now += ms;
    const due = pending.filter((item) => item.at <= now).sort((a, b) => a.at - b.at);
    pending = pending.filter((item) => item.at > now);
    for (const item of due) item.callback();
  };
  return { timers, advance, pendingCount: () => pending.length };
};

/** Lets the promise chains that are ready run to the end. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const response = (status: number, body: unknown = {}, headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers,
  text: () => Promise.resolve(JSON.stringify(body)),
  json: () => Promise.resolve(body),
  bytes: () => Promise.resolve(Uint8Array.from(JSON.stringify(body), (char) => char.charCodeAt(0))),
});

/** An `HttpClient` that answers each request with `answer` and records the signals it receives. */
const httpClient = (answer: () => Promise<HttpResponse>) => {
  const signals: AbortSignalLike[] = [];
  const client: HttpClient = {
    request(_url, init) {
      signals.push(init.signal);
      return answer();
    },
  };
  return { client, signals };
};

const unusedHttp: HttpClient = { request: () => Promise.reject(new Error('no network in this test')) };

const manifest = defineProviderManifest({
  id: 'example',
  name: { es: 'Ejemplo', en: 'Example' },
  auth: noAuth(),
  configSchema: z.object({ plan: z.enum(['demo', 'pro']).default('demo') }),
  hosts: ['api.example.com'],
  quota: { perMinute: 30 },
  provides: [marketQuote],
});

// A provider that requests a quote and normalizes the response `{ usd: number }`.
const quoteFetch: FetchHandler = async ({ query, http }) => {
  const res = await http.get('https://api.example.com/price', { query: { symbol: String(query['symbol']) } });
  const body = (await res.json()) as { usd: unknown };
  return { symbol: query['symbol'], price: body.usd, currency: query['currency'], change: {} };
};

const exampleProvider = (fetch: FetchHandler = quoteFetch, mapError?: MapError) =>
  defineProvider(manifest, { fetch: { [marketQuote.id]: fetch }, ...(mapError === undefined ? {} : { mapError }) });

const run = (provider: ReturnType<typeof exampleProvider>, http: HttpClient, timers: Timers = fakeTimers().timers) =>
  runProvider(provider, marketQuote, { query: { symbol: 'BTC' }, config: {}, http, timers });

describe('runProvider', () => {
  it('gives the normalized data, with the defaults of the query schema', async () => {
    const { client } = httpClient(() => Promise.resolve(response(200, { usd: 97_000 })));
    expect(await run(exampleProvider(), client)).toEqual({
      ok: true,
      data: { symbol: 'BTC', price: 97_000, currency: 'USD', change: {} },
    });
  });

  it('gives no data and the code schema for a response outside the schema', async () => {
    const { client } = httpClient(() => Promise.resolve(response(200, { usd: '97000' })));
    const result = await run(exampleProvider(), client);
    expect(result).toEqual({ ok: false, error: { code: 'schema', message: expect.any(String) } });
  });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [429, 'rate_limited'],
    [500, 'upstream'],
    [503, 'upstream'],
    [400, 'unknown'],
    [404, 'unknown'],
  ])('maps an HTTP %i to the SlotError %s', async (status, code) => {
    const { client } = httpClient(() => Promise.resolve(response(status)));
    expect(await run(exampleProvider(), client)).toEqual({ ok: false, error: { code, message: expect.stringContaining(`HTTP ${status}`) } });
  });

  it('maps a network failure of the http to network', async () => {
    const { client } = httpClient(() => Promise.reject(new ProviderError('network', 'ECONNREFUSED')));
    expect(await run(exampleProvider(), client)).toMatchObject({ ok: false, error: { code: 'network' } });
  });

  it('maps any other rejection of the http client (a fetch TypeError) to network', async () => {
    const { client } = httpClient(() => Promise.reject(new TypeError('fetch failed')));
    expect(await run(exampleProvider(), client)).toMatchObject({ ok: false, error: { code: 'network' } });
  });

  it('ignores a retryAfterMs that is not a finite wait of 0 or more', () => {
    expect(ProviderError.fromStatus(429, { retryAfterMs: Number.NaN }).retryAfterMs).toBeUndefined();
    expect(ProviderError.fromStatus(429, { retryAfterMs: -1 }).retryAfterMs).toBeUndefined();
    expect(ProviderError.fromStatus(429, { retryAfterMs: 30_000 }).retryAfterMs).toBe(30_000);
  });

  it('uses the mapError of the provider before the mapping of the status', async () => {
    const { client } = httpClient(() => Promise.resolve(response(400, { error: 'invalid key' })));
    const provider = exampleProvider(quoteFetch, (res) => (res.status === 400 ? ProviderError.fromStatus(401) : undefined));
    expect(await run(provider, client)).toMatchObject({ ok: false, error: { code: 'auth' } });
  });

  it('maps any other thrown value to unknown, without its text in the message', async () => {
    const provider = exampleProvider(() => Promise.reject(new Error('GET https://api.example.com/price?key=s3cret failed')));
    const result = await run(provider, unusedHttp);
    expect(result).toMatchObject({ ok: false, error: { code: 'unknown' } });
    expect(JSON.stringify(result)).not.toContain('s3cret');
  });

  it('a ProviderError of the provider gives its code but not its text', async () => {
    const provider = exampleProvider(() => Promise.reject(new ProviderError('auth', 'token=s3cret')));
    const result = await run(provider, unusedHttp);
    expect(result).toMatchObject({ ok: false, error: { code: 'auth' } });
    expect(JSON.stringify(result)).not.toContain('s3cret');
  });

  it('fails with timeout after 10 s with no answer, and aborts the signal of the request', async () => {
    const { timers, advance } = fakeTimers();
    const { client, signals } = httpClient(() => new Promise<HttpResponse>(() => {}));
    let result: unknown;
    void run(exampleProvider(), client, timers).then((value) => (result = value));
    await settle();

    advance(9_999);
    await settle();
    expect(result).toBeUndefined();
    expect(signals[0]?.aborted).toBe(false);

    advance(1);
    await settle();
    expect(result).toEqual({ ok: false, error: { code: 'timeout', message: expect.any(String) } });
    expect(signals[0]?.aborted).toBe(true);
  });

  it('a fast answer stops the timeout timer', async () => {
    const { timers, pendingCount } = fakeTimers();
    const { client } = httpClient(() => Promise.resolve(response(200, { usd: 1 })));
    await run(exampleProvider(), client, timers);
    expect(pendingCount()).toBe(0);
  });

  it('makes one attempt only without the retry option (the kit, pnpm record and pnpm render)', async () => {
    let requests = 0;
    const { client } = httpClient(() => {
      requests += 1;
      return Promise.resolve(response(503));
    });
    await run(exampleProvider(), client);
    expect(requests).toBe(1);
  });

  it.each([
    ['a query that does not validate', { query: { symbol: 'btc' }, config: {} }],
    ['a configuration that does not validate', { query: { symbol: 'BTC' }, config: { plan: 'gold' } }],
  ])('gives unknown and does not call the provider for %s', async (_name, input) => {
    let calls = 0;
    const provider = exampleProvider(() => {
      calls += 1;
      return Promise.resolve(marketQuote.examples.full);
    });
    const result = await runProvider(provider, marketQuote, { ...input, http: unusedHttp, timers: fakeTimers().timers });
    expect(result).toMatchObject({ ok: false, error: { code: 'unknown' } });
    expect(calls).toBe(0);
  });

  it('gives unknown for a capability that the provider does not provide', async () => {
    const other = { ...marketQuote, id: 'market.other' as typeof marketQuote.id };
    const result = await runProvider(exampleProvider(), other, { query: { symbol: 'BTC' }, config: {}, http: unusedHttp, timers: fakeTimers().timers });
    expect(result).toMatchObject({ ok: false, error: { code: 'unknown' } });
  });
});

describe('defineProvider', () => {
  it('rejects a provider without a fetch function for a provided capability', () => {
    expect(() => defineProvider(manifest, { fetch: {} })).toThrow(RangeError);
  });

  it('rejects a fetch function for a capability that the manifest does not provide', () => {
    expect(() => defineProvider(manifest, { fetch: { [marketQuote.id]: quoteFetch, 'weather.current': quoteFetch } })).toThrow(RangeError);
  });
});

describe('mock providers', () => {
  const runMock = (id: string, timers: Timers = fakeTimers().timers, query: Record<string, unknown> = { symbol: 'BTC' }) => {
    const provider = mockProviders([marketQuote], { timers }).find((p) => p.manifest.id === id);
    if (provider === undefined) throw new Error(`no mock ${id}`);
    return runProvider(provider, marketQuote, { query, config: {}, http: unusedHttp, timers });
  };

  it('have the ids and the manifests that the editor lists', () => {
    const runtimes = mockProviders([marketQuote], { timers: fakeTimers().timers }).map((p) => p.manifest);
    expect(runtimes).toEqual(mockManifests([marketQuote]));
  });

  it('mock:<capability> gives the full example', async () => {
    expect(await runMock('mock:market.quote')).toEqual({ ok: true, data: marketQuote.data.parse(marketQuote.examples.full) });
  });

  it('mock:<capability>:minimal gives the minimal example', async () => {
    expect(await runMock('mock:market.quote:minimal')).toEqual({ ok: true, data: marketQuote.data.parse(marketQuote.examples.minimal) });
  });

  it('a mock names the asset and the currency of its query, not the asset of the example', async () => {
    const sol = await runMock('mock:market.quote', undefined, { symbol: 'SOL', currency: 'EUR' });
    expect(sol).toMatchObject({ ok: true, data: { symbol: 'SOL', currency: 'EUR', price: marketQuote.examples.full.price } });
    expect(sol.ok && 'icon' in sol.data).toBe(false);
    expect(await runMock('mock:market.quote:minimal', undefined, { symbol: 'OP' })).toMatchObject({ ok: true, data: { symbol: 'OP', currency: 'USD' } });
  });

  it('a mock moves the hourly forecast of its example to the time that it gets, so the hours are never in the past', async () => {
    const timers = fakeTimers().timers;
    const provider = mockProviders([weatherCurrent], { timers, now: () => new Date('2026-12-09T09:41:00Z') }).find((p) => p.manifest.id === 'mock:weather.current');
    if (provider === undefined) throw new Error('no mock');
    const result = await runProvider(provider, weatherCurrent, { query: weatherCurrent.examples.query, config: {}, http: unusedHttp, timers });
    expect(result.ok && result.data.hours?.[0]?.time).toBe('2026-12-09T09:00:00.000Z');
  });

  it('mock:<capability>:error fails with a 5xx, which the widget sees as upstream', async () => {
    expect(await runMock('mock:market.quote:error')).toEqual({ ok: false, error: { code: 'upstream', message: expect.stringContaining('HTTP 503') } });
  });

  it('mock:<capability>:slow gives the full example after 5 s, not before', async () => {
    const { timers, advance } = fakeTimers();
    let result: unknown;
    void runMock('mock:market.quote:slow', timers).then((value) => (result = value));

    advance(4_999);
    await settle();
    expect(result).toBeUndefined();

    advance(1);
    await settle();
    expect(result).toEqual({ ok: true, data: marketQuote.data.parse(marketQuote.examples.full) });
  });
});
