import { z } from 'zod';
import { defineCapability } from './capability.js';

// The latest or the top headlines of the news (ADR-0028) [PROPOSED, waits for the review of the
// maintainer]. The query has the filters that the editor shows: the region, the topic, the news
// outlets and words to look for. Each provider applies the filters that its service has and says
// which ones in its manifest file. The time of the data is `observedAt` of the snapshot.
//
// The outlets are a fixed list (`newsSources`): a provider can request only the hosts of its
// manifest (ADR-0011), so the user selects an outlet from the list and never types a feed URL.
// To add an outlet, add it here (an addition: an older query stays valid) and to the providers
// that have it.

/** The regions of the query: the edition of Google News, and the default outlets of the other providers. */
export const newsRegions = ['ar', 'us', 'gb', 'es', 'mx', 'ca', 'au', 'in'] as const;
export type NewsRegion = (typeof newsRegions)[number];

export const newsRegionLabels: Readonly<Record<NewsRegion, string>> = {
  ar: 'Argentina (Spanish)',
  us: 'United States (English)',
  gb: 'United Kingdom (English)',
  es: 'Spain (Spanish)',
  mx: 'Mexico (Spanish)',
  ca: 'Canada (English)',
  au: 'Australia (English)',
  in: 'India (English)',
};

/** The topics of the query. `top` is the front page of the region; `nation` is the news of the region itself. */
export const newsTopics = ['top', 'world', 'nation', 'business', 'technology', 'science', 'health', 'sports', 'entertainment'] as const;
export type NewsTopic = (typeof newsTopics)[number];

export const newsTopicLabels: Readonly<Record<NewsTopic, string>> = {
  top: 'Top stories',
  world: 'World',
  nation: 'National',
  business: 'Business',
  technology: 'Technology',
  science: 'Science',
  health: 'Health',
  sports: 'Sports',
  entertainment: 'Entertainment',
};

/** The group of an outlet in the editor: where it is from. */
export type NewsSourceGroup = 'Argentina' | 'Spain' | 'United States' | 'United Kingdom' | 'International';

/** One news outlet: its name, the group of the editor, its region (for the default outlets) and the web domains of its articles. */
export type NewsSource = {
  readonly name: string;
  readonly group: NewsSourceGroup;
  readonly region: NewsRegion | null;
  readonly domains: readonly string[];
};

/** The news outlets that a query can name. The id is stored in the dashboard: it never changes. */
export const newsSources = {
  clarin: { name: 'Clarín', group: 'Argentina', region: 'ar', domains: ['clarin.com'] },
  'la-nacion': { name: 'La Nación', group: 'Argentina', region: 'ar', domains: ['lanacion.com.ar'] },
  infobae: { name: 'Infobae', group: 'Argentina', region: 'ar', domains: ['infobae.com'] },
  pagina12: { name: 'Página/12', group: 'Argentina', region: 'ar', domains: ['pagina12.com.ar'] },
  ambito: { name: 'Ámbito', group: 'Argentina', region: 'ar', domains: ['ambito.com'] },
  perfil: { name: 'Perfil', group: 'Argentina', region: 'ar', domains: ['perfil.com'] },
  cronista: { name: 'El Cronista', group: 'Argentina', region: 'ar', domains: ['cronista.com'] },
  'noticias-argentinas': { name: 'Noticias Argentinas', group: 'Argentina', region: 'ar', domains: ['noticiasargentinas.com'] },
  'el-pais': { name: 'El País', group: 'Spain', region: 'es', domains: ['elpais.com'] },
  'bbc-mundo': { name: 'BBC Mundo', group: 'International', region: null, domains: ['bbc.com/mundo'] },
  reuters: { name: 'Reuters', group: 'International', region: null, domains: ['reuters.com'] },
  'al-jazeera': { name: 'Al Jazeera', group: 'International', region: null, domains: ['aljazeera.com'] },
  france24: { name: 'France 24', group: 'International', region: null, domains: ['france24.com'] },
  ap: { name: 'AP News', group: 'United States', region: 'us', domains: ['apnews.com'] },
  nyt: { name: 'The New York Times', group: 'United States', region: 'us', domains: ['nytimes.com'] },
  npr: { name: 'NPR', group: 'United States', region: 'us', domains: ['npr.org'] },
  cnn: { name: 'CNN', group: 'United States', region: 'us', domains: ['cnn.com'] },
  'washington-post': { name: 'The Washington Post', group: 'United States', region: 'us', domains: ['washingtonpost.com'] },
  bloomberg: { name: 'Bloomberg', group: 'United States', region: 'us', domains: ['bloomberg.com'] },
  bbc: { name: 'BBC News', group: 'United Kingdom', region: 'gb', domains: ['bbc.com', 'bbc.co.uk'] },
  guardian: { name: 'The Guardian', group: 'United Kingdom', region: 'gb', domains: ['theguardian.com'] },
} as const satisfies Readonly<Record<string, NewsSource>>;
export type NewsSourceId = keyof typeof newsSources;
export const newsSourceIds = Object.keys(newsSources) as [NewsSourceId, ...NewsSourceId[]];

/** The most items of the data. A provider gives the newest or the top ones first. */
export const MAX_NEWS_ITEMS = 20;

const sourceLabels = Object.fromEntries(Object.entries(newsSources).map(([id, source]) => [id, source.name]));
const sourceGroups = Object.entries(newsSources).reduce<Record<string, string[]>>((groups, [id, source]) => {
  (groups[source.group] ??= []).push(id);
  return groups;
}, {});

const item = z.object({
  title: z.string().min(1).max(400).describe('The headline, as the outlet wrote it, with no name of the outlet at the end.'),
  source: z.string().min(1).max(80).describe('The name of the outlet, for example "Reuters".'),
  publishedAt: z.iso.datetime({ offset: true }).describe('The time of publication, as the outlet gives it.'),
  url: z.string().url().max(2000).optional().describe('The address of the article. The panel does not show it.'),
});

export const newsHeadlines = defineCapability({
  id: 'news.headlines',
  query: z.object({
    region: z
      .enum(newsRegions)
      .default('ar')
      .meta({
        title: 'Region',
        description: 'The country and the language of the news. Google News: its edition. The other providers: the outlets of this region when no outlet is selected.',
        optionLabels: newsRegionLabels,
      }),
    topic: z
      .enum(newsTopics)
      .default('top')
      .meta({
        title: 'Topic',
        description: 'Top stories, or one section. An outlet with no feed for the topic is left out. Bluesky has only the top stories.',
        optionLabels: newsTopicLabels,
      }),
    sources: z
      .array(z.enum(newsSourceIds))
      .max(8)
      .default([])
      .meta({
        title: 'Outlets',
        description: 'The outlets to show. Empty: the outlets of the region (Google News: all outlets).',
        input: 'tags',
        optionLabels: sourceLabels,
        optionGroups: sourceGroups,
      }),
    keywords: z
      .array(z.string().trim().min(2).max(40))
      .max(5)
      .default([])
      .meta({
        title: 'Keywords',
        description: 'Only the headlines with one of these words (no difference for capital letters and accents). Empty: all headlines.',
        input: 'tags',
        suggestions: ['Milei', 'dólar', 'inflación', 'economía', 'AI', 'climate', 'election', 'Fed', 'Bitcoin'],
      }),
  }),
  data: z.object({
    items: z.array(item).min(1).max(MAX_NEWS_ITEMS).describe('The headlines, the most important or the newest first.'),
    feed: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe('The name of the feed, for a heading: "Google News · Argentina", "Clarín, Perfil". Optional.'),
  }),
  examples: {
    full: {
      feed: 'Google News · Argentina',
      items: [
        {
          title: 'El Gobierno anunció un nuevo esquema de subsidios a la energía y al transporte que regirá desde enero para los hogares de ingresos medios y bajos',
          source: 'Clarín',
          publishedAt: '2026-12-04T11:52:00Z',
          url: 'https://www.clarin.com/politica/ejemplo.html',
        },
        { title: 'Central bank holds rates steady as inflation cools for a third month', source: 'Reuters', publishedAt: '2026-12-04T11:40:00Z' },
        { title: 'Ola de calor: rige una alerta amarilla para Buenos Aires y el conurbano', source: 'La Nación', publishedAt: '2026-12-04T11:31:00Z' },
        { title: 'Scientists map the deepest coral reef ever found in the Pacific', source: 'BBC News', publishedAt: '2026-12-04T11:05:00Z' },
        { title: 'El dólar oficial cerró estable y el riesgo país bajó a su menor nivel del año', source: 'Ámbito', publishedAt: '2026-12-04T10:48:00Z' },
        { title: 'Markets rally after record quarter for chipmakers', source: 'AP News', publishedAt: '2026-12-04T10:20:00Z' },
      ],
    },
    minimal: {
      items: [{ title: 'Central bank holds rates steady as inflation cools', source: 'Reuters', publishedAt: '2026-12-04T11:40:00Z' }],
    },
  },
});
