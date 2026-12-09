import { newsHeadlines } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth, z } from '@magicdashboard/sdk/manifest';

// The manifest of the `news-feeds` provider [PROPOSED, ADR-0028]: the public RSS feeds of a fixed
// list of news outlets (`feeds.ts`), with no API key and no account. The outlets publish these
// feeds for readers; some ask in their terms that a site shows only the title and a link, not
// changed (Clarín, Perfil), and Infobae asks for a written permission to reuse its content. The
// owner accepted this for a personal home device on 2026-12-09: the panel shows only the title,
// the outlet and the time. The editor reads this file: it imports only `sdk/manifest`,
// `capabilities` and `types`, never network code (ADR-0011).
//
// Filters of `news.headlines`: `sources` (the outlets), `region` (the outlets when `sources` is
// empty), `topic` (the section feed of each outlet that has one) and `keywords` (a filter of the
// titles).
//
// Quota [PROPOSED, ADR-0028]: one request for each outlet of the query, at most 8 in one run.
// The outlets state no limit. 40 requests in one minute let some news tiles start together; the
// `maxAgeMs` of the widget (30 min), not this value, sets the usual interval.

export const manifest = defineProviderManifest({
  id: 'news-feeds',
  name: { es: 'Medios (RSS)', en: 'News outlets (RSS)' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: [
    'feeds.bbci.co.uk',
    'feeds.elpais.com',
    'feeds.npr.org',
    'noticiasargentinas.com',
    'rss.nytimes.com',
    'www.aljazeera.com',
    'www.ambito.com',
    'www.clarin.com',
    'www.cronista.com',
    'www.france24.com',
    'www.infobae.com',
    'www.lanacion.com.ar',
    'www.pagina12.com.ar',
    'www.perfil.com',
    'www.theguardian.com',
  ],
  quota: { perMinute: 40 },
  provides: [newsHeadlines],
});
