import { describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth } from '../manifest/index.js';
import {
  defineProvider,
  isRetryable,
  parseRetryAfter,
  ProviderError,
  runProvider,
  z,
  type AbortSignalLike,
  type FetchHandler,
  type HttpClient,
  type HttpResponse,
  type QuotaDecision,
  type QuotaGate,
  type RetryOptions,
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
  return { timers, advance, now: () => now };
};

/** The `AbortController` of the runtime (the sdk has no DOM or Node types). */
const newController = () =>
  new (globalThis as unknown as { AbortController: new () => { readonly signal: AbortSignalLike; abort(): void } }).AbortController();

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const response = (status: number, body: unknown = {}, headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers,
  text: () => Promise.resolve(JSON.stringify(body)),
  json: () => Promise.resolve(body),
  bytes: () => Promise.resolve(new Uint8Array()),
});

/** An `HttpClient` that gives the answers in order (the last one again when there are no more), and records the time of each request. */
const scripted = (clock: () => number, answers: (() => Promise<HttpResponse>)[]) => {
  const times: number[] = [];
  const client: HttpClient = {
    request() {
      times.push(clock());
      const answer = answers[Math.min(times.length - 1, answers.length - 1)];
      if (answer === undefined) throw new Error('no answer');
      return answer();
    },
  };
  return { client, times };
};

const manifest = defineProviderManifest({
  id: 'example',
  name: { es: 'Ejemplo', en: 'Example' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['api.example.com'],
  quota: { perMinute: 30 },
  provides: [marketQuote],
});

const quoteFetch: FetchHandler = async ({ query, http }) => {
  const res = await http.get('https://api.example.com/price');
  const body = (await res.json()) as { usd: unknown };
  return { symbol: query['symbol'], price: body.usd, currency: query['currency'], change: {} };
};
const provider = defineProvider(manifest, { fetch: { [marketQuote.id]: quoteFetch } });

const ok = () => Promise.resolve(response(200, { usd: 97_000 }));
const status = (code: number, headers: Record<string, string> = {}) => () => Promise.resolve(response(code, {}, headers));

/** No jitter: `random() = 0` gives the lower bound of each backoff (half of 1 s, 2 s, …). */
const retry: RetryOptions = { retries: 2, initialDelayMs: 1_000, maxDelayMs: 10_000, retryAfterCapMs: 60_000, random: () => 0 };

/** Runs the provider and moves the fake time in steps until the result arrives. */
const runToEnd = async (client: HttpClient, fake: ReturnType<typeof fakeTimers>, extra: { retry?: RetryOptions; quota?: QuotaGate } = { retry }) => {
  let result: Awaited<ReturnType<typeof runProvider>> | undefined;
  void runProvider(provider, marketQuote, { query: { symbol: 'BTC' }, config: {}, http: client, timers: fake.timers, ...extra }).then((value) => (result = value));
  for (let step = 0; step < 10_000 && result === undefined; step++) {
    await settle();
    if (result === undefined) fake.advance(100);
  }
  await settle();
  return result;
};

describe('runProvider with retries (card 2.7)', () => {
  it('retries a 5xx with an exponential backoff on the injected timers, and gives the data of a later success', async () => {
    const fake = fakeTimers();
    const { client, times } = scripted(fake.now, [status(503), status(502), ok]);
    expect(await runToEnd(client, fake)).toMatchObject({ ok: true, data: { price: 97_000 } });
    // Backoff with random() = 0: 1 s / 2 = 500 ms, then 2 s / 2 = 1 000 ms.
    expect(times).toEqual([0, 500, 1_500]);
  });

  it('the jitter of the backoff comes from the injected random source', async () => {
    const fake = fakeTimers();
    const { client, times } = scripted(fake.now, [status(503), ok]);
    await runToEnd(client, fake, { retry: { ...retry, random: () => 0.99 } });
    // 1 s × (1 + 0.99) / 2 = 995 ms, rounded down; the fake time moves in steps of 100 ms.
    expect(times[1]).toBe(1_000);
  });

  it('stops after the last retry and gives the error of the last attempt', async () => {
    const fake = fakeTimers();
    const { client, times } = scripted(fake.now, [status(503)]);
    expect(await runToEnd(client, fake)).toMatchObject({ ok: false, error: { code: 'upstream' } });
    expect(times).toHaveLength(3);
  });

  it.each([
    ['a 401', status(401), 'auth'],
    ['a 403', status(403), 'auth'],
    ['a 404', status(404), 'unknown'],
    ['data outside the schema', () => Promise.resolve(response(200, { usd: 'many' })), 'schema'],
  ])('does not retry %s', async (_name, answer, code) => {
    const fake = fakeTimers();
    const { client, times } = scripted(fake.now, [answer]);
    expect(await runToEnd(client, fake)).toMatchObject({ ok: false, error: { code } });
    expect(times).toHaveLength(1);
  });

  it('retries a network failure and a timeout; the 10 s timeout is for each attempt', async () => {
    const fake = fakeTimers();
    const { client, times } = scripted(fake.now, [() => Promise.reject(new TypeError('fetch failed')), () => new Promise<HttpResponse>(() => {}), ok]);
    expect(await runToEnd(client, fake)).toMatchObject({ ok: true });
    // network at 0 → 500 ms backoff → hang until the timeout at 10 500 → 1 000 ms backoff.
    expect(times).toEqual([0, 500, 11_500]);
  });

  it('a 429 waits for its Retry-After (and a margin of 1 s) before the retry', async () => {
    const fake = fakeTimers();
    const { client, times } = scripted(fake.now, [status(429, { 'retry-after': '30' }), ok]);
    expect(await runToEnd(client, fake)).toMatchObject({ ok: true });
    expect(times).toEqual([0, 31_000]);
  });

  it('an abort of the run during the backoff ends the run at once with the last failure, and starts no new attempt', async () => {
    const fake = fakeTimers();
    const controller = newController();
    const { client, times } = scripted(fake.now, [status(503), ok]);
    let result: Awaited<ReturnType<typeof runProvider>> | undefined;
    void runProvider(provider, marketQuote, { query: { symbol: 'BTC' }, config: {}, http: client, timers: fake.timers, retry, signal: controller.signal }).then((value) => (result = value));
    await settle();
    expect(times).toHaveLength(1);
    controller.abort();
    await settle();
    expect(result).toMatchObject({ ok: false, error: { code: 'upstream' } });
    fake.advance(10_000);
    await settle();
    expect(times).toHaveLength(1);
  });

  it('an abort of the run aborts the attempt in flight', async () => {
    const fake = fakeTimers();
    const controller = newController();
    const signals: AbortSignalLike[] = [];
    const client: HttpClient = {
      request: (_url, init) => {
        signals.push(init.signal);
        return new Promise<HttpResponse>(() => {});
      },
    };
    let result: Awaited<ReturnType<typeof runProvider>> | undefined;
    void runProvider(provider, marketQuote, { query: { symbol: 'BTC' }, config: {}, http: client, timers: fake.timers, retry, signal: controller.signal }).then((value) => (result = value));
    await settle();
    controller.abort();
    await settle();
    expect(signals[0]?.aborted).toBe(true);
    expect(result).toMatchObject({ ok: false, error: { code: 'unknown' } });
  });

  it('a Retry-After longer than the cap is not retried: the result carries the wait', async () => {
    const fake = fakeTimers();
    const { client, times } = scripted(fake.now, [status(429, { 'retry-after': '3600' }), ok]);
    expect(await runToEnd(client, fake)).toMatchObject({ ok: false, error: { code: 'rate_limited' }, retryAfterMs: 3_600_000 });
    expect(times).toHaveLength(1);
  });

  it('a 429 blocks the quota gate of the (provider, connection) for its Retry-After', async () => {
    const fake = fakeTimers();
    const blocks: number[] = [];
    const quota: QuotaGate = { take: () => Promise.resolve({ ok: true }), blockFor: (ms) => blocks.push(ms) };
    const { client } = scripted(fake.now, [status(429, { 'retry-after': '20' }), ok]);
    await runToEnd(client, fake, { retry, quota });
    expect(blocks).toEqual([20_000]);
  });

  it('takes one quota unit before each request, also before each retry', async () => {
    const fake = fakeTimers();
    let taken = 0;
    const quota: QuotaGate = { take: () => ((taken += 1), Promise.resolve({ ok: true })), blockFor: () => {} };
    const { client, times } = scripted(fake.now, [status(503), ok]);
    await runToEnd(client, fake, { retry, quota });
    expect(taken).toBe(times.length);
    expect(taken).toBe(2);
  });

  it('a quota with no unit sends no request, is not retried, and gives rate_limited with the wait of the quota', async () => {
    const fake = fakeTimers();
    const refused: QuotaDecision = { ok: false, retryAfterMs: 86_400_000 };
    const quota: QuotaGate = { take: () => Promise.resolve(refused), blockFor: () => {} };
    const { client, times } = scripted(fake.now, [ok]);
    expect(await runToEnd(client, fake, { retry, quota })).toMatchObject({ ok: false, error: { code: 'rate_limited' }, retryAfterMs: 86_400_000 });
    expect(times).toHaveLength(0);
  });

  it('the quota refuses a retry after it gave the first unit: no request beyond the quota, and the result keeps the real failure', async () => {
    const fake = fakeTimers();
    let units = 1;
    const quota: QuotaGate = {
      take: () => Promise.resolve(units > 0 ? ((units -= 1), { ok: true }) : { ok: false, retryAfterMs: 40_000 }),
      blockFor: () => {},
    };
    const { client, times } = scripted(fake.now, [status(503), ok]);
    expect(await runToEnd(client, fake, { retry, quota })).toMatchObject({ ok: false, error: { code: 'upstream' }, retryAfterMs: 40_000 });
    expect(times).toHaveLength(1);
  });
});

describe('isRetryable', () => {
  it('does not retry not_supported and no_recent_data (card 2.8): a new attempt gives the same answer', () => {
    expect(isRetryable('not_supported')).toBe(false);
    expect(isRetryable('no_recent_data')).toBe(false);
  });
});

describe('parseRetryAfter', () => {
  it('reads a number of seconds', () => {
    expect(parseRetryAfter({ 'retry-after': '120' })).toBe(120_000);
  });

  it('measures an HTTP-date from the Date header of the response, not from the clock of the device', () => {
    expect(parseRetryAfter({ 'retry-after': 'Wed, 21 Oct 2026 07:28:30 GMT', date: 'Wed, 21 Oct 2026 07:28:00 GMT' })).toBe(30_000);
  });

  it.each([
    ['no header', {}],
    ['an HTTP-date without a Date header', { 'retry-after': 'Wed, 21 Oct 2026 07:28:30 GMT' }],
    ['a value that is not valid', { 'retry-after': 'soon' }],
    ['a negative number', { 'retry-after': '-5' }],
  ])('gives no wait for %s', (_name, headers) => {
    expect(parseRetryAfter(headers)).toBeUndefined();
  });

  it('the default mapping of a 429 keeps the wait of Retry-After', async () => {
    const fake = fakeTimers();
    const { client } = scripted(fake.now, [status(429, { 'retry-after': '7' })]);
    const result = await runProvider(provider, marketQuote, { query: { symbol: 'BTC' }, config: {}, http: client, timers: fake.timers });
    expect(result).toMatchObject({ ok: false, error: { code: 'rate_limited' }, retryAfterMs: 7_000 });
    expect(new ProviderError('rate_limited', 'x', { retryAfterMs: undefined }).retryAfterMs).toBeUndefined();
  });
});
