import { marketQuote } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth, z } from '@magicdashboard/sdk/manifest';

// The manifest of the `coinbase` provider (card 2.8, ADR-0019): the public market data of
// Coinbase Exchange, with no API key and no account. The editor reads it: it imports only
// `sdk/manifest`, `capabilities` and `types`, never network code (ADR-0011).
//
// Quota [PROPOSED, ADR-0019 row "Quota of the manifest"]: each run makes 2 requests (candles of
// 5 min and of 1 h) and each request uses one unit (card 2.7), so 10 units are 5 runs in one
// minute. That lets the first runs of up to 5 price keys start together at boot with no
// `rate_limited`. The public limit of the service is 10 requests/s for each IP address. The
// `maxAgeMs` of the widget, not this value, sets the usual interval (about 11.5 min for `price`
// on the HAT (E)).

export const manifest = defineProviderManifest({
  id: 'coinbase',
  name: { es: 'Coinbase', en: 'Coinbase' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['api.exchange.coinbase.com'],
  quota: { perMinute: 10 },
  provides: [marketQuote],
});
