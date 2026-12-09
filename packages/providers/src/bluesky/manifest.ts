import { newsHeadlines } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth, z } from '@magicdashboard/sdk/manifest';

// The manifest of the `bluesky` provider [PROPOSED, ADR-0028]: the public posts of news outlets on
// Bluesky, through the public AppView API (`public.api.bsky.app`), with no account and no key.
// Outlets post each article there a few minutes after they publish it (observed on 2026-12-09:
// Reuters, AP, The New York Times, Infobae, El País). The editor reads this file: it imports only
// `sdk/manifest`, `capabilities` and `types`, never network code (ADR-0011).
//
// Filters of `news.headlines`: `sources` (the outlets with an account, `index.ts`), `region` (the
// outlets when `sources` is empty) and `keywords` (a filter of the titles). Bluesky has no
// sections: a topic other than `top` is `not_supported`.
//
// Quota [PROPOSED, ADR-0028]: the documentation of Bluesky gives 3,000 requests in 5 minutes for
// each IP address. Each run makes one request for each outlet, at most 8. 40 requests in one minute
// is far below the limit.

export const manifest = defineProviderManifest({
  id: 'bluesky',
  name: { es: 'Bluesky', en: 'Bluesky' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['public.api.bsky.app'],
  quota: { perMinute: 40 },
  provides: [newsHeadlines],
});
