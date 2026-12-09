import { describe, expect, it } from 'vitest';
import { newsHeadlines } from '@magicdashboard/capabilities';
import { testProvider } from '@magicdashboard/plugin-testing';
import { runProvider, type HttpClient, type HttpResponse, type Timers } from '@magicdashboard/sdk/provider';
import provider, { byOutletInTurn, feedNameOf, searchOf, titleWithoutSource } from './index.js';

// The `google-news` provider [PROPOSED, ADR-0028]. The kit case replays the top stories of the
// Argentine edition that `pnpm record google-news` recorded on 2026-12-09, cut to the first 12
// items to keep the file small. The other tests give hand-made feeds through a stub client.

describe('google-news with the provider kit', () => {
  it('gives valid data from its recording, normalizes 401, 429 and a timeout, and requests only its host', async () => {
    const report = await testProvider(provider, {
      cases: [{ name: 'AR top stories', capability: newsHeadlines, query: {}, recording: 'news-headlines.jsonl' }],
    });
    expect(report.problems).toEqual([]);
    expect(report.cases.map((c) => c.requests)).toEqual([1]);
  });
});

const feed = (items: string): HttpResponse => {
  const body = `<rss version="2.0"><channel><title>Google News</title>${items}</channel></rss>`;
  return { status: 200, headers: {}, text: async () => body, json: async () => JSON.parse(body), bytes: async () => new Uint8Array() };
};

const stubClient = (answer: HttpResponse) => {
  const urls: string[] = [];
  const queries: Record<string, unknown>[] = [];
  const client: HttpClient = {
    request: async (url, init) => {
      urls.push(url);
      queries.push({ ...init.query });
      return answer;
    },
  };
  return { client, urls, queries };
};

const noTimers: Timers = { after: () => () => {} };
const run = (client: HttpClient, query: unknown) => runProvider(provider, newsHeadlines, { query, config: {}, http: client, timers: noTimers });

const item = (title: string, source: string, time: string, related = 0) =>
  `<item><title>${title} - ${source}</title><link>https://news.google.com/rss/articles/x</link><pubDate>${time}</pubDate>` +
  `<description>&lt;ol&gt;${'&lt;li&gt;x&lt;/li&gt;'.repeat(related)}&lt;/ol&gt;</description><source url="https://www.example.com">${source}</source></item>`;

describe('google-news requests', () => {
  it('requests the front page or the section of the topic, in the edition of the region', async () => {
    const answer = feed(item('Headline', 'Reuters', 'Wed, 09 Dec 2026 20:00:00 GMT'));
    const top = stubClient(answer);
    await run(top.client, { region: 'us' });
    expect(top.urls).toEqual(['https://news.google.com/rss']);
    expect(top.queries).toEqual([{ hl: 'en-US', gl: 'US', ceid: 'US:en' }]);
    const section = stubClient(answer);
    await run(section.client, { region: 'ar', topic: 'business' });
    expect(section.urls).toEqual(['https://news.google.com/rss/headlines/section/topic/BUSINESS']);
    expect(section.queries).toEqual([{ hl: 'es-419', gl: 'AR', ceid: 'AR:es-419' }]);
  });

  it('searches the last day with the keywords and the sites of the outlets', async () => {
    const { client, queries } = stubClient(feed(item('Headline', 'Clarín', 'Wed, 09 Dec 2026 20:00:00 GMT')));
    await run(client, { region: 'ar', sources: ['clarin', 'la-nacion'], keywords: ['dólar blue', 'Milei'] });
    // Google News gives one site only for `site:a OR site:b`: one search for each outlet.
    expect(queries.map((query) => query['q'])).toEqual(['("dólar blue" OR Milei) site:clarin.com when:1d', '("dólar blue" OR Milei) site:lanacion.com.ar when:1d']);
    expect(searchOf(['Milei'], ['clarin.com', 'lanacion.com.ar'])).toBe('Milei (site:clarin.com OR site:lanacion.com.ar) when:1d');
    expect(searchOf(['inflación'], [])).toBe('inflación when:1d');
  });
});

describe('google-news data', () => {
  it('removes the outlet from the end of the title and keeps the order of Google', async () => {
    const { client } = stubClient(
      feed(item('Second in time - but first', 'Clarín', 'Wed, 09 Dec 2026 19:00:00 GMT', 4) + item('Newer', 'Reuters', 'Wed, 09 Dec 2026 21:00:00 GMT', 1)),
    );
    const result = await run(client, { region: 'ar' });
    expect(result).toEqual({
      ok: true,
      data: {
        feed: 'Google News · Argentina',
        items: [
          { title: 'Second in time - but first', source: 'Clarín', publishedAt: '2026-12-09T19:00:00.000Z', url: 'https://news.google.com/rss/articles/x' },
          { title: 'Newer', source: 'Reuters', publishedAt: '2026-12-09T21:00:00.000Z', url: 'https://news.google.com/rss/articles/x' },
        ],
      },
    });
    expect(titleWithoutSource('Only - Reuters', 'AP')).toBe('Only - Reuters');
  });

  it('orders the results of a search newest first', async () => {
    const { client } = stubClient(feed(item('Old', 'A', 'Wed, 09 Dec 2026 10:00:00 GMT') + item('New', 'B', 'Wed, 09 Dec 2026 21:00:00 GMT')));
    const result = await run(client, { keywords: ['news'] });
    expect(result.ok && result.data.items.map((i) => i.title)).toEqual(['New', 'Old']);
  });

  it('gives no_recent_data for a feed with no item (a search with no result)', async () => {
    const { client } = stubClient(feed(''));
    expect(await run(client, { keywords: ['zzzz'] })).toEqual({ ok: false, error: { code: 'no_recent_data', message: expect.any(String) } });
  });
});

describe('google-news with several outlets', () => {
  it('takes the outlets in turn, each newest first, so the outlet that publishes most does not fill the list', () => {
    const at = (minute: number) => `2026-12-04T11:${String(minute).padStart(2, '0')}:00.000Z`;
    const items = [
      { title: 'c1', source: 'Clarín', publishedAt: at(50) },
      { title: 'c2', source: 'Clarín', publishedAt: at(40) },
      { title: 'c3', source: 'Clarín', publishedAt: at(30) },
      { title: 'r1', source: 'Reuters', publishedAt: at(10) },
      { title: 'r2', source: 'Reuters', publishedAt: at(20) },
    ];
    expect(byOutletInTurn(items).map((item) => item.title)).toEqual(['c1', 'r2', 'c2', 'r1', 'c3']);
  });
});

describe('the name of a Google News feed', () => {
  it('names the country and the section, the outlets, or the keywords', () => {
    expect(feedNameOf({ region: 'ar', topic: 'top', sources: [], keywords: [] })).toBe('Google News · Argentina');
    expect(feedNameOf({ region: 'us', topic: 'business', sources: [], keywords: [] })).toBe('Google News · United States · Business');
    expect(feedNameOf({ region: 'ar', topic: 'top', sources: ['clarin', 'la-nacion'], keywords: [] })).toBe('Clarín, La Nación');
    expect(feedNameOf({ region: 'ar', topic: 'top', sources: [], keywords: ['Milei', 'dólar'] })).toBe('Google News · Argentina · Milei, dólar');
  });
});
