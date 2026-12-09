import type { NewsRegion, NewsSourceId, NewsTopic } from '@magicdashboard/capabilities';

// The RSS feeds of each outlet that the `news-feeds` provider reads [PROPOSED, ADR-0028]. Each URL
// was read on 2026-12-09 and gave items of that day. `top` is the front page or the latest news of
// the outlet; a topic that an outlet has no feed for is absent. Each host here must be in the
// `hosts` of the manifest (a test checks it).

export type OutletFeeds = Partial<Record<NewsTopic, string>> & { readonly top: string };

export const FEEDS: Readonly<Partial<Record<NewsSourceId, OutletFeeds>>> = {
  clarin: {
    top: 'https://www.clarin.com/rss/lo-ultimo/',
    world: 'https://www.clarin.com/rss/mundo/',
    nation: 'https://www.clarin.com/rss/politica/',
    business: 'https://www.clarin.com/rss/economia/',
    technology: 'https://www.clarin.com/rss/tecnologia/',
    sports: 'https://www.clarin.com/rss/deportes/',
    entertainment: 'https://www.clarin.com/rss/espectaculos/',
  },
  'la-nacion': { top: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml' },
  infobae: { top: 'https://www.infobae.com/arc/outboundfeeds/rss/' },
  pagina12: { top: 'https://www.pagina12.com.ar/arc/outboundfeeds/rss/portada/' },
  ambito: { top: 'https://www.ambito.com/rss/pages/home.xml' },
  perfil: { top: 'https://www.perfil.com/feed' },
  cronista: { top: 'https://www.cronista.com/arc/outboundfeeds/rss/' },
  'noticias-argentinas': { top: 'https://noticiasargentinas.com/rss' },
  'el-pais': { top: 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada' },
  'bbc-mundo': { top: 'https://feeds.bbci.co.uk/mundo/rss.xml' },
  'al-jazeera': { top: 'https://www.aljazeera.com/xml/rss/all.xml', world: 'https://www.aljazeera.com/xml/rss/all.xml' },
  france24: { top: 'https://www.france24.com/en/rss', business: 'https://www.france24.com/en/business/rss' },
  nyt: {
    top: 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml',
    world: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml',
    nation: 'https://rss.nytimes.com/services/xml/rss/nyt/US.xml',
    business: 'https://rss.nytimes.com/services/xml/rss/nyt/Business.xml',
    technology: 'https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml',
    science: 'https://rss.nytimes.com/services/xml/rss/nyt/Science.xml',
    health: 'https://rss.nytimes.com/services/xml/rss/nyt/Health.xml',
    entertainment: 'https://rss.nytimes.com/services/xml/rss/nyt/Arts.xml',
  },
  npr: {
    top: 'https://feeds.npr.org/1001/rss.xml',
    world: 'https://feeds.npr.org/1004/rss.xml',
    business: 'https://feeds.npr.org/1006/rss.xml',
    technology: 'https://feeds.npr.org/1019/rss.xml',
    science: 'https://feeds.npr.org/1007/rss.xml',
    health: 'https://feeds.npr.org/1128/rss.xml',
  },
  bbc: {
    top: 'https://feeds.bbci.co.uk/news/rss.xml',
    world: 'https://feeds.bbci.co.uk/news/world/rss.xml',
    nation: 'https://feeds.bbci.co.uk/news/uk/rss.xml',
    business: 'https://feeds.bbci.co.uk/news/business/rss.xml',
    technology: 'https://feeds.bbci.co.uk/news/technology/rss.xml',
    science: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml',
    health: 'https://feeds.bbci.co.uk/news/health/rss.xml',
    sports: 'https://feeds.bbci.co.uk/sport/rss.xml',
    entertainment: 'https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml',
  },
  guardian: {
    top: 'https://www.theguardian.com/international/rss',
    world: 'https://www.theguardian.com/world/rss',
    nation: 'https://www.theguardian.com/uk-news/rss',
    business: 'https://www.theguardian.com/business/rss',
    technology: 'https://www.theguardian.com/technology/rss',
    science: 'https://www.theguardian.com/science/rss',
    health: 'https://www.theguardian.com/society/health/rss',
    sports: 'https://www.theguardian.com/sport/rss',
    entertainment: 'https://www.theguardian.com/culture/rss',
  },
};

/** The outlets of a query with no outlet: the light feeds of the region, or international outlets in English. */
export const DEFAULT_OUTLETS: Readonly<Record<NewsRegion, readonly NewsSourceId[]>> = {
  ar: ['clarin', 'pagina12', 'perfil', 'noticias-argentinas'],
  es: ['el-pais', 'bbc-mundo'],
  mx: ['bbc-mundo', 'el-pais'],
  us: ['nyt', 'npr'],
  gb: ['bbc', 'guardian'],
  ca: ['bbc', 'al-jazeera', 'nyt'],
  au: ['bbc', 'guardian', 'al-jazeera'],
  in: ['bbc', 'al-jazeera', 'guardian'],
};
