import { MAX_NEWS_ITEMS, newsHeadlines, newsRegionLabels, newsSources, newsTopicLabels, type NewsRegion, type NewsTopic } from '@magicdashboard/capabilities';
import { defineProvider, fetcher, parseFeed, ProviderError, type FeedItem } from '@magicdashboard/sdk/provider';
import { manifest } from './manifest.js';

// The runtime of the `google-news` provider [PROPOSED, ADR-0028]. Server only. It uses only the
// `http` that it receives and only the host of its manifest. The SDK applies the timeout, the
// retries, the quota and the error codes of 401, 429 and 5xx: this file does not do them again.
//
// One run = one request, or one request for each outlet when there are two outlets or more:
// - no outlet and no keyword: the feed of the topic in the edition of the region
//   (`/rss` for the top stories, `/rss/headlines/section/topic/<TOPIC>` for a section), in the
//   order of Google News (the most important story first);
// - outlets or keywords: a search of the last day (`/rss/search?q=... when:1d`), newest first
//   (with two outlets or more: one search for each outlet, then each outlet in turn). The outlets
//   become `site:` terms and the keywords `OR` terms.
//
// Google writes " - <outlet>" at the end of each title, and the outlet in `<source>`: the provider
// removes the suffix. The description of a top story lists at most 5 articles of other outlets
// about the same story, so it does not tell how many outlets have the story: the provider does
// not read it. The order of the feed is the importance.

const BASE = 'https://news.google.com/rss';

/**
 * The parameters of the edition of each region (`hl`, `gl`, `ceid`), as the links of
 * news.google.com give them (read on 2026-12-09).
 */
export const EDITIONS: Readonly<Record<NewsRegion, { hl: string; gl: string; ceid: string }>> = {
  ar: { hl: 'es-419', gl: 'AR', ceid: 'AR:es-419' },
  us: { hl: 'en-US', gl: 'US', ceid: 'US:en' },
  gb: { hl: 'en-GB', gl: 'GB', ceid: 'GB:en' },
  es: { hl: 'es', gl: 'ES', ceid: 'ES:es' },
  mx: { hl: 'es-419', gl: 'MX', ceid: 'MX:es-419' },
  ca: { hl: 'en-CA', gl: 'CA', ceid: 'CA:en' },
  au: { hl: 'en-AU', gl: 'AU', ceid: 'AU:en' },
  in: { hl: 'en-IN', gl: 'IN', ceid: 'IN:en' },
};

/** The section of each topic; `top` is the front page (`/rss`). */
const SECTIONS: Readonly<Record<Exclude<NewsTopic, 'top'>, string>> = {
  world: 'WORLD',
  nation: 'NATION',
  business: 'BUSINESS',
  technology: 'TECHNOLOGY',
  science: 'SCIENCE',
  health: 'HEALTH',
  sports: 'SPORTS',
  entertainment: 'ENTERTAINMENT',
};

/** A term of the search: in quotes when it has a space. A quote of the user is removed. */
const term = (text: string): string => {
  const clean = text.replace(/"/g, '').trim();
  return /\s/.test(clean) ? `"${clean}"` : clean;
};

/** The search text: `(k1 OR k2) (site:a OR site:b) when:1d`. */
export const searchOf = (keywords: readonly string[], domains: readonly string[]): string => {
  const group = (terms: readonly string[]): string[] => (terms.length === 0 ? [] : [terms.length === 1 ? terms[0]! : `(${terms.join(' OR ')})`]);
  return [...group(keywords.map(term)), ...group(domains.map((domain) => `site:${domain}`)), 'when:1d'].join(' ');
};

/** The title without " - <outlet>" at its end. */
export const titleWithoutSource = (title: string, source: string | undefined): string => {
  if (source === undefined) return title;
  const suffix = ` - ${source}`;
  return title.endsWith(suffix) && title.length > suffix.length ? title.slice(0, -suffix.length).trim() : title;
};

const itemOf = (item: FeedItem) => {
  if (item.publishedAt === undefined) return null;
  const source = item.source?.name ?? 'Google News';
  return {
    title: titleWithoutSource(item.title, item.source?.name),
    source,
    publishedAt: item.publishedAt,
    ...(item.link !== undefined && item.link.startsWith('https://') ? { url: item.link } : {}),
  };
};

type Item = NonNullable<ReturnType<typeof itemOf>>;

/**
 * The name of the feed, for the heading of the widget: the outlets, else "Google News" and the
 * country ("Google News · Argentina"); the topic when it is a section, and the keywords.
 */
export const feedNameOf = (query: { region: NewsRegion; topic: NewsTopic; sources: readonly (keyof typeof newsSources)[]; keywords: readonly string[] }): string => {
  const parts =
    query.sources.length > 0
      ? [query.sources.map((id) => newsSources[id].name).join(', ')]
      : ['Google News', newsRegionLabels[query.region].replace(/ \(.*\)$/, '')];
  if (query.topic !== 'top' && query.sources.length === 0 && query.keywords.length === 0) parts.push(newsTopicLabels[query.topic]);
  if (query.keywords.length > 0) parts.push(query.keywords.join(', '));
  return parts.join(' · ');
};

/**
 * The items of each outlet in turn, each outlet newest first: a search sorts by time only, so
 * the outlet that publishes most often would fill the list alone.
 */
export const byOutletInTurn = (items: readonly Item[]): Item[] => {
  const outlets = new Map<string, Item[]>();
  for (const item of [...items].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))) {
    outlets.set(item.source, [...(outlets.get(item.source) ?? []), item]);
  }
  const lists = [...outlets.values()];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, index) => lists.flatMap((list) => (list[index] === undefined ? [] : [list[index]]))).flat();
};

export default defineProvider(manifest, {
  fetch: {
    [newsHeadlines.id]: fetcher(newsHeadlines, async ({ query, http }) => {
      const edition = EDITIONS[query.region];
      const domains = query.sources.flatMap((id) => newsSources[id].domains.filter((domain) => !domain.includes('/')));
      const search = query.keywords.length > 0 || domains.length > 0;
      const url = search ? `${BASE}/search` : query.topic === 'top' ? BASE : `${BASE}/headlines/section/topic/${SECTIONS[query.topic]}`;
      const itemsOf = async (sites: readonly string[]) => {
        const response = await http.get(url, {
          query: { ...(search ? { q: searchOf(query.keywords, sites) } : {}), ...edition },
          headers: { 'user-agent': 'magicdashboard', accept: 'application/rss+xml, application/xml, text/xml' },
        });
        return parseFeed(await response.text(), MAX_NEWS_ITEMS * 2)
          .map(itemOf)
          .filter((item) => item !== null);
      };
      // Google News gives the items of only one site for `site:a OR site:b` when there is no keyword
      // (tested on 2026-12-09), so with two outlets or more each outlet is one search, at the same time.
      // An outlet that fails is left out; when all fail, the run fails with the first error.
      let ordered: Item[];
      if (domains.length > 1) {
        const results = await Promise.allSettled(domains.map((domain) => itemsOf([domain])));
        const lists = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
        const failed = results.find((result) => result.status === 'rejected');
        if (lists.length === 0 && failed !== undefined) throw failed.reason;
        ordered = byOutletInTurn(lists.flat());
      } else {
        const items = await itemsOf(domains);
        // A search: the newest first; the feed of a topic keeps the order of Google News.
        ordered = search ? items.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)) : items;
      }
      if (ordered.length === 0) throw new ProviderError('no_recent_data', 'Google News has no headline for this query.');
      return { items: ordered.slice(0, MAX_NEWS_ITEMS), feed: feedNameOf(query).slice(0, 80) };
    }),
  },
});
