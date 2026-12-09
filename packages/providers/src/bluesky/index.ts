import { MAX_NEWS_ITEMS, newsHeadlines, newsSources, type NewsRegion, type NewsSourceId } from '@magicdashboard/capabilities';
import { defineProvider, fetcher, matchesKeywords, mergeNewest, ProviderError, z } from '@magicdashboard/sdk/provider';
import { manifest } from './manifest.js';

// The runtime of the `bluesky` provider [PROPOSED, ADR-0028]. Server only. It uses only the `http`
// that it receives and only the host of its manifest. The SDK applies the timeout, the retries,
// the quota and the error codes of 401, 429 and 5xx: this file does not do them again.
//
// One run = one request for each outlet: `GET /xrpc/app.bsky.feed.getAuthorFeed?actor=<handle>
// &filter=posts_no_replies&limit=15`, all at the same time. A repost (an entry with a `reason`)
// is left out. The headline is the title of the link card of the post (`embed.external.title`),
// else the first line of the text without links. The items of all outlets go in one list, newest
// first, with at most 4 items of each outlet. When some outlets fail, the provider gives the items
// of the others; when all fail, it throws the error of the first one.

const FEED_URL = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed';

/** The Bluesky account of each outlet that has an active one (checked on 2026-12-09). */
export const HANDLES: Readonly<Partial<Record<NewsSourceId, string>>> = {
  infobae: 'infobae.bsky.social',
  'la-nacion': 'lanacioncom.bsky.social',
  'el-pais': 'elpais.com',
  reuters: 'reuters.com',
  'al-jazeera': 'aljazeera.com',
  ap: 'apnews.com',
  nyt: 'nytimes.com',
  npr: 'npr.org',
  cnn: 'cnn.com',
  'washington-post': 'washingtonpost.com',
  bloomberg: 'bloomberg.com',
  guardian: 'theguardian.com',
};

/** The outlets of a query with no outlet. */
const DEFAULT_OUTLETS: Readonly<Record<NewsRegion, readonly NewsSourceId[]>> = {
  ar: ['infobae', 'la-nacion'],
  es: ['el-pais'],
  mx: ['el-pais'],
  us: ['ap', 'nyt', 'npr'],
  gb: ['guardian', 'reuters'],
  ca: ['reuters', 'ap'],
  au: ['reuters', 'guardian'],
  in: ['reuters', 'al-jazeera'],
};

const POSTS_PER_OUTLET = 15;
const PER_OUTLET = 4;

/** The part of the response that the provider reads (observed on 2026-12-09). */
const feedSchema = z.object({
  feed: z.array(
    z.object({
      reason: z.unknown().optional(),
      post: z.object({
        indexedAt: z.string().optional(),
        record: z.object({ text: z.string().optional(), createdAt: z.string().optional() }).loose(),
        embed: z.object({ external: z.object({ uri: z.string().optional(), title: z.string().optional() }).optional() }).loose().optional(),
      }),
    }),
  ),
});
type Entry = z.output<typeof feedSchema>['feed'][number];

/** The first line of a post, without links and without spaces at the ends. */
const textLine = (text: string): string =>
  (text.split('\n').find((line) => line.trim() !== '') ?? '')
    .replace(/\bhttps?:\/\/\S+/g, '')
    .replace(/\b[\w-]+(?:\.[\w-]+)+\/\S*/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The headline of a post: the title of its link card, else the first line of its text. */
export const headlineOf = (entry: Entry): string => {
  const card = entry.post.embed?.external?.title?.replace(/\s+/g, ' ').trim();
  return card !== undefined && card !== '' ? card : textLine(entry.post.record.text ?? '');
};

const isoOf = (text: string | undefined): string | undefined => {
  if (text === undefined) return undefined;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
};

export default defineProvider(manifest, {
  fetch: {
    [newsHeadlines.id]: fetcher(newsHeadlines, async ({ query, http }) => {
      if (query.topic !== 'top') throw new ProviderError('not_supported', 'Bluesky has only the top stories of each outlet.');
      const outlets = (query.sources.length > 0 ? query.sources : DEFAULT_OUTLETS[query.region]).flatMap((id) => {
        const handle = HANDLES[id];
        return handle === undefined ? [] : [{ id, handle }];
      });
      if (outlets.length === 0) throw new ProviderError('not_supported', 'No selected outlet has an account on Bluesky.');

      const results = await Promise.allSettled(
        outlets.map(async ({ id, handle }) => {
          const response = await http.get(FEED_URL, { query: { actor: handle, filter: 'posts_no_replies', limit: POSTS_PER_OUTLET } });
          let body: unknown;
          try {
            body = await response.json();
          } catch (cause) {
            throw new ProviderError('schema', 'The feed of Bluesky is not JSON.', { cause });
          }
          const parsed = feedSchema.safeParse(body);
          if (!parsed.success) throw new ProviderError('schema', 'The feed of Bluesky does not have the expected shape.');
          const source = newsSources[id].name;
          return parsed.data.feed.flatMap((entry) => {
            const title = headlineOf(entry);
            const publishedAt = isoOf(entry.post.record.createdAt) ?? isoOf(entry.post.indexedAt);
            if (entry.reason !== undefined || title === '' || publishedAt === undefined || !matchesKeywords(title, query.keywords)) return [];
            const url = entry.post.embed?.external?.uri;
            return [{ title, source, publishedAt, ...(url?.startsWith('https://') === true ? { url } : {}) }];
          });
        }),
      );
      const lists = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
      if (lists.length === 0) throw (results[0] as PromiseRejectedResult).reason;
      const items = mergeNewest(lists, MAX_NEWS_ITEMS, PER_OUTLET);
      if (items.length === 0) throw new ProviderError('no_recent_data', 'The outlets have no post for this query.');
      // The name of the feed: the outlets ("Reuters, AP News").
      return { items, feed: outlets.map(({ id }) => newsSources[id].name).join(', ').slice(0, 80) };
    }),
  },
});
