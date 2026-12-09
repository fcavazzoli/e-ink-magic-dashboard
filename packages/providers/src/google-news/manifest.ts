import { newsHeadlines } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth, z } from '@magicdashboard/sdk/manifest';

// The manifest of the `google-news` provider [PROPOSED, ADR-0028]: the RSS feeds of Google News,
// with no API key and no account. Google News groups the articles of many outlets by story and
// orders the stories, so the top stories of a region come from many outlets. The text of the feed
// permits only personal, non-commercial use in a feed reader: the owner accepted this for a home
// device on 2026-12-09 (the dashboard is a personal desk device). The editor reads this file: it
// imports only `sdk/manifest`, `capabilities` and `types`, never network code (ADR-0011).
//
// Filters of `news.headlines`: `region` (the edition), `topic` (a section), `sources` and
// `keywords`. With outlets or keywords, the provider searches the last day of Google News (the
// search has no topic and no order of importance).
//
// Quota [PROPOSED, ADR-0028]: Google states no limit for these feeds. Each run makes one request
// (a redirect is part of it). 10 requests in one minute let some news tiles start together; the
// `maxAgeMs` of the widget (30 min), not this value, sets the usual interval.

export const manifest = defineProviderManifest({
  id: 'google-news',
  name: { es: 'Google Noticias', en: 'Google News' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['news.google.com'],
  // One run makes up to 8 requests (one for each outlet).
  quota: { perMinute: 30 },
  provides: [newsHeadlines],
});
