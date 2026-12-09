import { describe, expect, it } from 'vitest';
import { newsHeadlines } from '@magicdashboard/capabilities';
import { testProvider } from '@magicdashboard/plugin-testing';
import { ProviderError, runProvider, type HttpClient, type HttpResponse, type Timers } from '@magicdashboard/sdk/provider';
import { FEEDS } from './feeds.js';
import provider from './index.js';
import { manifest } from './manifest.js';

// The `news-feeds` provider [PROPOSED, ADR-0028]. The kit case replays the feeds of Clarín and
// BBC News that `pnpm record news-feeds` recorded on 2026-12-09. The other tests give hand-made
// feeds through a stub client.

describe('news-feeds with the provider kit', () => {
  it('gives valid data from its recording, normalizes 401, 429 and a timeout, and requests only its hosts', async () => {
    const report = await testProvider(provider, {
      cases: [{ name: 'Clarín and BBC', capability: newsHeadlines, query: { sources: ['clarin', 'bbc'] }, recording: 'news-headlines.jsonl' }],
    });
    expect(report.problems).toEqual([]);
    expect(report.cases.map((c) => c.requests)).toEqual([2]);
  });

  it('has each host of its feeds in the hosts of the manifest', () => {
    const hosts = Object.values(FEEDS).flatMap((feeds) => Object.values(feeds).map((url) => /^https:\/\/([^/]+)\//.exec(url)?.[1] ?? url));
    expect(hosts.filter((host) => !manifest.hosts.includes(host))).toEqual([]);
  });
});

const feedResponse = (items: string): HttpResponse => {
  const body = `<rss version="2.0"><channel>${items}</channel></rss>`;
  return { status: 200, headers: {}, text: async () => body, json: async () => JSON.parse(body), bytes: async () => new Uint8Array() };
};
const item = (title: string, minute: number) => `<item><title>${title}</title><link>https://x.example/${minute}</link><pubDate>Wed, 09 Dec 2026 20:${String(minute).padStart(2, '0')}:00 GMT</pubDate></item>`;

/** A client that answers each URL with its feed of `answers`, or throws its error. */
const stubClient = (answers: Readonly<Record<string, HttpResponse | Error>>) => {
  const urls: string[] = [];
  const client: HttpClient = {
    request: async (url) => {
      urls.push(url);
      const answer = answers[url];
      if (answer === undefined) throw new Error(`no answer for ${url}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return { client, urls };
};

const noTimers: Timers = { after: () => () => {} };
const run = (client: HttpClient, query: unknown) => runProvider(provider, newsHeadlines, { query, config: {}, http: client, timers: noTimers });

describe('news-feeds outlets and topics', () => {
  it('reads the outlets of the region when the query names none', async () => {
    const answers = Object.fromEntries(['clarin', 'pagina12', 'perfil', 'noticias-argentinas'].map((id, k) => [FEEDS[id as 'clarin']!.top, feedResponse(item(`Item ${id}`, k))]));
    const { client, urls } = stubClient(answers);
    const result = await run(client, { region: 'ar' });
    expect(urls).toHaveLength(4);
    expect(result.ok && result.data.items.map((i) => i.source)).toEqual(['Noticias Argentinas', 'Perfil', 'Página/12', 'Clarín']);
  });

  it('reads the section feed of the topic and leaves out an outlet with no feed for it', async () => {
    const { client, urls } = stubClient({ [FEEDS.bbc!.technology!]: feedResponse(item('Chips', 1)) });
    await run(client, { sources: ['bbc', 'infobae'], topic: 'technology' });
    expect(urls).toEqual([FEEDS.bbc!.technology]);
    expect(await run(stubClient({}).client, { sources: ['infobae'], topic: 'technology' })).toEqual({ ok: false, error: { code: 'not_supported', message: expect.any(String) } });
  });
});

describe('news-feeds merge', () => {
  it('gives the newest first, at most 4 items of one outlet, and only the titles with a keyword', async () => {
    const many = Array.from({ length: 8 }, (_, k) => item(`Clarín ${k} economía`, 50 - k)).join('');
    const { client } = stubClient({ [FEEDS.clarin!.top]: feedResponse(many), [FEEDS.bbc!.top]: feedResponse(item('BBC economía', 1) + item('BBC other', 2)) });
    const result = await run(client, { sources: ['clarin', 'bbc'], keywords: ['Economia'] });
    expect(result.ok && result.data.items.map((i) => i.title)).toEqual(['Clarín 0 economía', 'Clarín 1 economía', 'Clarín 2 economía', 'Clarín 3 economía', 'BBC economía']);
  });

  it('gives the items of the other outlets when one fails, and the error when all fail', async () => {
    const down = new ProviderError('network', 'down');
    const partial = stubClient({ [FEEDS.clarin!.top]: down, [FEEDS.bbc!.top]: feedResponse(item('BBC', 1)) });
    expect(await run(partial.client, { sources: ['clarin', 'bbc'] })).toMatchObject({ ok: true, data: { items: [{ title: 'BBC', source: 'BBC News' }] } });
    const all = stubClient({ [FEEDS.clarin!.top]: down, [FEEDS.bbc!.top]: down });
    expect(await run(all.client, { sources: ['clarin', 'bbc'] })).toEqual({ ok: false, error: { code: 'network', message: expect.any(String) } });
  });
});
