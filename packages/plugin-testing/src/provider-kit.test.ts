import { describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { apiKey, defineProviderManifest } from '@magicdashboard/sdk/manifest';
import { defineProvider, fetcher, ProviderError, z, type AnyProvider, type MapError } from '@magicdashboard/sdk/provider';
import { parseRecording, REDACTED, testProvider, type RecordingLine } from './provider-kit.js';

// Card 1.35: the provider kit finds a request to a host outside `hosts` and a 401, 429 or timeout
// that the provider does not normalize. The providers of this file are broken on purpose. No
// network: the client of the kit answers each request.

const HOST = 'api.example.test';

const manifest = defineProviderManifest({
  id: 'kit-test',
  name: { es: 'Prueba', en: 'Test' },
  auth: apiKey({ in: 'query', name: 'key' }),
  configSchema: z.object({}),
  hosts: [HOST],
  quota: {},
  provides: [marketQuote],
});

type Options = { host?: string; swallow?: boolean; mapError?: MapError; noRequest?: boolean };

/** A provider of `market.quote` that requests `https://<host>/v1/price`. */
const quoteProvider = ({ host = HOST, swallow = false, mapError, noRequest = false }: Options = {}): AnyProvider =>
  defineProvider(manifest, {
    ...(mapError === undefined ? {} : { mapError }),
    fetch: {
      [marketQuote.id]: fetcher(marketQuote, async ({ query, http }) => {
        if (noRequest) return { symbol: query.symbol, price: 1, currency: query.currency, change: {} };
        try {
          const response = await http.get(`https://${host}/v1/price`, { query: { symbol: query.symbol, currency: query.currency } });
          const body = (await response.json()) as { price: number; change24h: number };
          return { symbol: query.symbol, price: body.price, currency: query.currency, change: { '24h': body.change24h } };
        } catch (error) {
          // The error that a broken provider hides: it shows a price of 0 in place of the error.
          if (swallow) return { symbol: query.symbol, price: 0, currency: query.currency, change: {} };
          throw error;
        }
      }),
    },
  }) as unknown as AnyProvider;

const line = (body: unknown, status = 200): RecordingLine => ({
  // The SDK `http` adds the API key; `pnpm record` redacts it.
  request: { method: 'GET', url: `https://${HOST}/v1/price?symbol=BTC&currency=USD&key=REDACTED` },
  response: { status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
});

const btc = (recording: readonly RecordingLine[]) => [{ name: 'btc', capability: marketQuote, query: { symbol: 'BTC' }, recording }];

describe('provider kit', () => {
  it('passes a provider that gives valid data from its recording and normalizes 401, 429 and timeout', async () => {
    const report = await testProvider(quoteProvider(), { cases: btc([line({ price: 97250.5, change24h: -1.85 })]) });
    expect(report.problems).toEqual([]);
    expect(report.cases).toEqual([{ name: 'btc', requests: 1, errors: { '401': 'auth', '429': 'rate_limited', timeout: 'timeout' } }]);
  });

  it('finds a request to a host that is not in hosts', async () => {
    const report = await testProvider(quoteProvider({ host: 'evil.example.org' }), { cases: btc([line({ price: 1, change24h: 0 })]) });
    expect(report.problems).toContainEqual({ kind: 'host-not-allowed', case: 'btc', detail: 'https://evil.example.org is not an https host of manifest.hosts' });
    expect(report.problems.map((problem) => problem.kind)).toContain('data-invalid');
  });

  it.each([
    ['a port that is not the default port', `${HOST}:8443`, 'url-not-allowed', `the port 8443 of ${HOST} is not the default port of https:`],
    ['a user name in the URL', `user@${HOST}`, 'url-not-allowed', `a request URL to ${HOST} has a user name or a password`],
    ['an IP address', '93.184.216.34', 'host-not-allowed', '93.184.216.34 is an IP address, not a host of manifest.hosts'],
  ])('finds a request that the real client stops: %s', async (_name, host, kind, detail) => {
    const report = await testProvider(quoteProvider({ host }), { cases: btc([line({ price: 1, change24h: 0 })]) });
    expect(report.problems).toContainEqual({ kind, case: 'btc', detail });
    expect(report.problems.map((problem) => problem.kind)).toContain('data-invalid');
  });

  it('finds a provider that never ends, and names the case', async () => {
    const hanging = defineProvider(manifest, {
      fetch: {
        [marketQuote.id]: fetcher(marketQuote, async ({ http, signal }) => {
          await http.get(`https://${HOST}/v1/price`, { query: { symbol: 'BTC', currency: 'USD' } });
          // It waits for an event that never comes; only the abort of the runner ends it.
          return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
        }),
      },
    }) as unknown as AnyProvider;
    // The deadline fires at the next macrotask: after the recorded answer, before a real wait.
    const nextTask = { after: (_ms: number, callback: () => void) => { const handle = setTimeout(callback, 0); return () => clearTimeout(handle); } };
    const report = await testProvider(hanging, { cases: btc([line({ price: 1, change24h: 0 })]), timers: nextTask });
    expect(report.problems).toEqual([{ kind: 'data-invalid', case: 'btc', detail: 'the runner gave the error timeout, not data of market.quote' }]);
  });

  it('finds a provider that hides a 401, a 429 and a timeout behind data', async () => {
    const report = await testProvider(quoteProvider({ swallow: true }), { cases: btc([line({ price: 97250.5, change24h: -1.85 })]) });
    expect(report.problems).toEqual([
      { kind: 'error-not-normalized', case: 'btc (401)', detail: 'the provider gave data, not the error auth' },
      { kind: 'error-not-normalized', case: 'btc (429)', detail: 'the provider gave data, not the error rate_limited' },
      { kind: 'error-not-normalized', case: 'btc (timeout)', detail: 'the provider gave data, not the error timeout' },
    ]);
  });

  it('finds a mapError that gives a 401 the wrong code', async () => {
    const wrongCode: MapError = (response) => (response.status === 401 ? new ProviderError('upstream', 'denied') : undefined);
    const report = await testProvider(quoteProvider({ mapError: wrongCode }), { cases: btc([line({ price: 1, change24h: 0 })]) });
    expect(report.problems).toEqual([{ kind: 'error-not-normalized', case: 'btc (401)', detail: 'the error is upstream, not auth' }]);
  });

  it('finds data that is not valid for the capability, a request without a recording and a recording line that was not used', async () => {
    const invalid = await testProvider(quoteProvider(), { cases: btc([line({ price: 'a lot', change24h: 0 })]) });
    expect(invalid.problems.map((problem) => problem.kind)).toEqual(['data-invalid']);

    const noRecording = await testProvider(quoteProvider(), { cases: [{ name: 'eth', capability: marketQuote, query: { symbol: 'ETH' }, recording: [line({ price: 1, change24h: 0 })] }] });
    expect(noRecording.problems.map((problem) => problem.kind)).toEqual(['recording-missing', 'data-invalid', 'recording-unused']);
  });

  it('gives not-applicable for the error runs of a provider that sends no request', async () => {
    const report = await testProvider(quoteProvider({ noRequest: true }), { cases: [{ name: 'local', capability: marketQuote, query: { symbol: 'BTC' } }] });
    expect(report.problems).toEqual([]);
    expect(report.cases).toEqual([{ name: 'local', requests: 0, errors: { '401': 'not-applicable', '429': 'not-applicable', timeout: 'not-applicable' } }]);
  });
});

describe('provider kit: requests with a body', () => {
  const GRAPHQL = `https://${HOST}/graphql`;
  /** A provider that sends two POST requests to the same URL, with the bodies `first` and `second`. */
  const graphqlProvider = (first: string, second: string): AnyProvider =>
    defineProvider(manifest, {
      fetch: {
        [marketQuote.id]: fetcher(marketQuote, async ({ query, http }) => {
          const headers = { 'content-type': 'application/json' };
          const price = (await (await http.request(GRAPHQL, { method: 'POST', headers, body: first })).json()) as { value: number };
          const change = (await (await http.request(GRAPHQL, { method: 'POST', headers, body: second })).json()) as { value: number };
          return { symbol: query.symbol, price: price.value, currency: query.currency, change: { '24h': change.value } };
        }),
      },
    }) as unknown as AnyProvider;
  const post = (body: string, value: number, headers?: Record<string, string>): RecordingLine => ({
    request: { method: 'POST', url: `${GRAPHQL}?key=REDACTED`, body, ...(headers === undefined ? {} : { headers }) },
    response: { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value }) },
  });

  it('answers each request with the line of its body, also when the recording has another order', async () => {
    // The recording has the second query first: an answer by order would give the price -2.
    const report = await testProvider(graphqlProvider('{"q":"price"}', '{"q":"change"}'), {
      cases: [{ name: 'gql', capability: marketQuote, query: { symbol: 'BTC' }, recording: [post('{"q":"change"}', -2), post('{"q":"price"}', 97000)] }],
    });
    expect(report.problems).toEqual([]);
  });

  it('finds a provider whose body is different from the recording', async () => {
    const report = await testProvider(graphqlProvider('{"q":"broken"}', '{"q":"change"}'), {
      cases: [{ name: 'gql', capability: marketQuote, query: { symbol: 'BTC' }, recording: [post('{"q":"price"}', 97000), post('{"q":"change"}', -2)] }],
    });
    expect(report.problems.map((problem) => problem.kind)).toEqual(['recording-missing', 'data-invalid', 'recording-unused', 'recording-unused']);
    expect(report.problems[0]?.detail).toBe(`no recorded response for POST https://${HOST}/graphql (a line with the same method and URL does not match: the body is different)`);
  });

  it('compares a header that the provider sends with the recording, but not a REDACTED value or a header of the client', async () => {
    const recording = (contentType: string) => [
      post('{"q":"price"}', 97000, { 'Content-Type': contentType, authorization: REDACTED, 'user-agent': 'magicdashboard' }),
      post('{"q":"change"}', -2),
    ];
    const provider = graphqlProvider('{"q":"price"}', '{"q":"change"}');
    const same = await testProvider(provider, { cases: [{ name: 'gql', capability: marketQuote, query: { symbol: 'BTC' }, recording: recording('application/json') }] });
    expect(same.problems).toEqual([]);
    const different = await testProvider(provider, { cases: [{ name: 'gql', capability: marketQuote, query: { symbol: 'BTC' }, recording: recording('text/plain') }] });
    expect(different.problems[0]?.detail).toContain('the header content-type is different');
  });
});

describe('recordings in JSON lines', () => {
  it('reads one redacted request/response pair for each line and skips empty lines', () => {
    const text = `${JSON.stringify(line({ price: 1, change24h: 0 }))}\n\n${JSON.stringify(line({ price: 2, change24h: 0 }, 500))}\n`;
    const lines = parseRecording(text);
    expect(lines.map((item) => item.response.status)).toEqual([200, 500]);
    expect(lines[0]?.request.url).toContain('key=REDACTED');
  });

  it('names the line that is not a recording line', () => {
    expect(() => parseRecording('{"request":{}}', 'btc.jsonl')).toThrow(/btc\.jsonl:1 is not a recording line/);
    expect(() => parseRecording('\nnot json', 'btc.jsonl')).toThrow(/btc\.jsonl:2 is not JSON/);
  });
});
