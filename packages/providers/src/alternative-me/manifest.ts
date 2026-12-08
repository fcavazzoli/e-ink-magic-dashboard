import { marketSentiment } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth, z } from '@magicdashboard/sdk/manifest';

// The manifest of the `alternative-me` provider [PROPOSED, ADR-0025]: the "Crypto Fear & Greed
// Index" of alternative.me, with no API key and no account. The editor reads it: it imports only
// `sdk/manifest`, `capabilities` and `types`, never network code (ADR-0011).
//
// Quota [PROPOSED, ADR-0025]: each run makes 1 request. The service gives a new value once a day
// and states no rate limit, so 10 requests in one minute are much more than a dashboard needs.

export const manifest = defineProviderManifest({
  id: 'alternative-me',
  name: { es: 'Alternative.me', en: 'Alternative.me' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['api.alternative.me'],
  quota: { perMinute: 10 },
  provides: [marketSentiment],
});
