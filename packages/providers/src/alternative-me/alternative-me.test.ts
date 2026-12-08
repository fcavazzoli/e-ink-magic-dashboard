import { describe, expect, it } from 'vitest';
import { marketSentiment } from '@magicdashboard/capabilities';
import { testProvider } from '@magicdashboard/plugin-testing';
import { runProvider, type HttpClient, type Timers } from '@magicdashboard/sdk/provider';
import provider, { bandOfValue } from './index.js';

// The `alternative-me` provider [PROPOSED, ADR-0025]. The kit case replays the response that
// `pnpm record alternative-me` recorded from the real service on 2026-12-08. The other tests give
// the provider hand-made responses through a stub client.

describe('alternative-me with the provider kit', () => {
  it('gives valid data from its recording, normalizes 401, 429 and a timeout, and requests only its hosts', async () => {
    const report = await testProvider(provider, {
      cases: [{ name: 'fear and greed', capability: marketSentiment, query: {}, recording: 'market-sentiment.jsonl' }],
    });
    expect(report.problems).toEqual([]);
    expect(report.cases).toEqual([{ name: 'fear and greed', requests: 1, errors: { '401': 'auth', '429': 'rate_limited', timeout: 'timeout' } }]);
  });
});

/** A client that answers each request with `body` (status 200) and keeps the requested URLs. */
const stubClient = (body: unknown) => {
  const urls: string[] = [];
  const client: HttpClient = {
    request: async (url, init) => {
      urls.push(`${url}?${Object.entries(init.query ?? {}).map(([k, v]) => `${k}=${String(v)}`).join('&')}`);
      return { status: 200, headers: {}, text: async () => JSON.stringify(body), json: async () => body, bytes: async () => new Uint8Array() };
    },
  };
  return { client, urls };
};

const noTimers: Timers = { after: () => () => {} };
const run = (client: HttpClient) => runProvider(provider, marketSentiment, { query: {}, config: {}, http: client, timers: noTimers });

/** A response of the service: the days newest first, as it gives them. */
const days = (...values: [value: string, label: string][]) => ({
  name: 'Fear and Greed Index',
  data: values.map(([value, value_classification], index) => ({ value, value_classification, timestamp: String(1796688000 - index * 86400) })),
  metadata: { error: null },
});

describe('alternative-me index', () => {
  it('gives the value of today, its band and the source, and the history oldest first', async () => {
    const { client, urls } = stubClient(days(['7', 'Extreme Fear'], ['30', 'Fear'], ['60', 'Greed']));
    expect(await run(client)).toEqual({ ok: true, data: { value: 7, band: 'extreme-fear', source: 'alternative.me', history: [60, 30, 7] } });
    expect(urls).toEqual(['https://api.alternative.me/fng/?limit=30']);
  });

  it('maps each classification text of the service to its band', async () => {
    const bandOf = async (label: string) => {
      const result = await run(stubClient(days(['50', label])).client);
      return result.ok ? result.data.band : result.error.code;
    };
    expect(await Promise.all(['Extreme Fear', 'Fear', 'Neutral', 'Greed', 'Extreme Greed'].map(bandOf))).toEqual(['extreme-fear', 'fear', 'neutral', 'greed', 'extreme-greed']);
  });

  it('with a classification text that it does not know, takes the band from the value', async () => {
    const result = await run(stubClient(days(['80', 'Euphoria'])).client);
    expect(result.ok && result.data.band).toBe('extreme-greed');
    expect([24, 25, 46, 47, 54, 55, 75, 76].map(bandOfValue)).toEqual(['extreme-fear', 'fear', 'fear', 'neutral', 'neutral', 'greed', 'greed', 'extreme-greed']);
  });

  it('with only one day, gives no history', async () => {
    const result = await run(stubClient(days(['40', 'Fear'])).client);
    expect(result.ok && result.data).toEqual({ value: 40, band: 'fear', source: 'alternative.me' });
  });

  it('an error text of the service, no days or a value that is not 0 to 100 gives an error code, not the text of the service', async () => {
    expect(await run(stubClient({ data: [], metadata: { error: 'secret detail' } }).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
    expect(await run(stubClient({ ...days(['40', 'Fear']), metadata: { error: 'secret detail' } }).client)).toMatchObject({ ok: false, error: { code: 'upstream' } });
    expect(await run(stubClient(days(['140', 'Greed'])).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
    const failed = await run(stubClient({ ...days(['40', 'Fear']), metadata: { error: 'secret detail' } }).client);
    expect(JSON.stringify(failed)).not.toContain('secret detail');
  });
});
