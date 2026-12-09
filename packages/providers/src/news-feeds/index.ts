import { MAX_NEWS_ITEMS, newsHeadlines, newsSources, newsTopicLabels, type NewsSourceId } from '@magicdashboard/capabilities';
import { defineProvider, fetcher, matchesKeywords, mergeNewest, parseFeed, ProviderError } from '@magicdashboard/sdk/provider';
import { DEFAULT_OUTLETS, FEEDS } from './feeds.js';
import { manifest } from './manifest.js';

// The runtime of the `news-feeds` provider [PROPOSED, ADR-0028]. Server only. It uses only the
// `http` that it receives and only the hosts of its manifest. The SDK applies the timeout, the
// retries, the quota and the error codes of 401, 429 and 5xx: this file does not do them again.
//
// One run = one request for each outlet of the query (the outlets of the region when the query
// names none), all at the same time, in the section feed of the topic. An outlet with no feed for
// the topic is left out. The items of all outlets go in one list, newest first, with at most 4
// items of each outlet (`mergeNewest`), so a large outlet does not fill the list. When some
// outlets fail, the provider gives the items of the others; when all fail, it throws the error of
// the first one.

/** The most items that the provider reads from one feed (some feeds have 100). */
const ITEMS_PER_FEED = 30;
/** The most items of one outlet in the list. */
const PER_OUTLET = 4;

export default defineProvider(manifest, {
  fetch: {
    [newsHeadlines.id]: fetcher(newsHeadlines, async ({ query, http }) => {
      const outlets: readonly NewsSourceId[] = query.sources.length > 0 ? query.sources : DEFAULT_OUTLETS[query.region];
      const feeds = outlets.flatMap((id) => {
        const url = FEEDS[id]?.[query.topic];
        return url === undefined ? [] : [{ id, url }];
      });
      if (feeds.length === 0) throw new ProviderError('not_supported', 'No selected outlet has a feed for this topic.');

      const results = await Promise.allSettled(
        feeds.map(async ({ id, url }) => {
          const response = await http.get(url, { headers: { 'user-agent': 'magicdashboard', accept: 'application/rss+xml, application/xml, text/xml' } });
          const source = newsSources[id].name;
          return parseFeed(await response.text(), ITEMS_PER_FEED).flatMap((item) =>
            item.publishedAt === undefined || !matchesKeywords(item.title, query.keywords)
              ? []
              : [{ title: item.title, source, publishedAt: item.publishedAt, ...(item.link?.startsWith('https://') === true ? { url: item.link } : {}) }],
          );
        }),
      );
      const lists = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
      if (lists.length === 0) throw (results[0] as PromiseRejectedResult).reason;
      const items = mergeNewest(lists, MAX_NEWS_ITEMS, PER_OUTLET);
      if (items.length === 0) throw new ProviderError('no_recent_data', 'The outlets have no headline for this query.');
      // The name of the feed: the outlets, and the topic when it is a section ("Clarín, Perfil · Business").
      const names = feeds.map(({ id }) => newsSources[id].name).join(', ');
      return { items, feed: (query.topic === 'top' ? names : `${names} · ${newsTopicLabels[query.topic]}`).slice(0, 80) };
    }),
  },
});
