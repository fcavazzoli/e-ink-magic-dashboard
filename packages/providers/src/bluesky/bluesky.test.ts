import { describe, expect, it } from 'vitest';
import { newsHeadlines } from '@magicdashboard/capabilities';
import { testProvider } from '@magicdashboard/plugin-testing';
import { runProvider, type HttpClient, type HttpResponse, type Timers } from '@magicdashboard/sdk/provider';
import provider from './index.js';

// The `bluesky` provider [PROPOSED, ADR-0028]. The kit case replays the posts of Reuters and
// Infobae that `pnpm record bluesky` recorded on 2026-12-09, cut to the first 8 posts of each to
// keep the file small. The other tests give hand-made feeds through a stub client.

describe('bluesky with the provider kit', () => {
  it('gives valid data from its recording, normalizes 401, 429 and a timeout, and requests only its host', async () => {
    const report = await testProvider(provider, {
      cases: [{ name: 'Reuters and Infobae', capability: newsHeadlines, query: { sources: ['reuters', 'infobae'] }, recording: 'news-headlines.jsonl' }],
    });
    expect(report.problems).toEqual([]);
    expect(report.cases.map((c) => c.requests)).toEqual([2]);
  });
});

const json = (body: unknown): HttpResponse => ({ status: 200, headers: {}, text: async () => JSON.stringify(body), json: async () => body, bytes: async () => new Uint8Array() });

const post = (o: { text?: string; card?: string; uri?: string; at: string; repost?: boolean }) => ({
  ...(o.repost === true ? { reason: { $type: 'app.bsky.feed.defs#reasonRepost' } } : {}),
  post: {
    indexedAt: o.at,
    record: { text: o.text ?? '', createdAt: o.at },
    ...(o.card === undefined ? {} : { embed: { $type: 'app.bsky.embed.external#view', external: { title: o.card, uri: o.uri ?? 'https://www.reuters.com/a' } } }),
  },
});

const stubClient = (body: unknown) => {
  const actors: string[] = [];
  const client: HttpClient = {
    request: async (_url, init) => {
      actors.push(String(init.query?.['actor']));
      return json(body);
    },
  };
  return { client, actors };
};

const noTimers: Timers = { after: () => () => {} };
const run = (client: HttpClient, query: unknown) => runProvider(provider, newsHeadlines, { query, config: {}, http: client, timers: noTimers });

describe('bluesky posts', () => {
  it('takes the title of the link card, else the first line of the text without links, and leaves out reposts', async () => {
    const { client, actors } = stubClient({
      feed: [
        post({ card: 'Card title', text: 'Some text https://reut.rs/x', at: '2026-12-09T20:00:00Z' }),
        post({ text: 'Breaking: a text post nyti.ms/4Ab8DMc\nsecond line www.lanacion.com.ar/x', at: '2026-12-09T19:00:00Z' }),
        post({ card: 'A repost', at: '2026-12-09T21:00:00Z', repost: true }),
      ],
    });
    const result = await run(client, { sources: ['reuters'] });
    expect(actors).toEqual(['reuters.com']);
    expect(result).toEqual({
      ok: true,
      data: {
        feed: 'Reuters',
        items: [
          { title: 'Card title', source: 'Reuters', publishedAt: '2026-12-09T20:00:00.000Z', url: 'https://www.reuters.com/a' },
          { title: 'Breaking: a text post', source: 'Reuters', publishedAt: '2026-12-09T19:00:00.000Z' },
        ],
      },
    });
  });

  it('requests the outlets of the region with no outlet, and refuses a topic or outlets that Bluesky does not have', async () => {
    const { client, actors } = stubClient({ feed: [post({ card: 'X', at: '2026-12-09T20:00:00Z' })] });
    await run(client, { region: 'ar' });
    expect(actors).toEqual(['infobae.bsky.social', 'lanacioncom.bsky.social']);
    const notSupported = { ok: false, error: { code: 'not_supported', message: expect.any(String) } };
    expect(await run(client, { topic: 'business' })).toEqual(notSupported);
    expect(await run(client, { sources: ['clarin'] })).toEqual(notSupported);
  });

  it('gives a schema error for a response that is not a feed', async () => {
    expect(await run(stubClient({ error: 'InvalidRequest' }).client, { sources: ['reuters'] })).toEqual({ ok: false, error: { code: 'schema', message: expect.any(String) } });
  });
});
