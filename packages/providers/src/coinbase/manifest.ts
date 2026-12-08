import { marketQuote } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth, z } from '@magicdashboard/sdk/manifest';

// The manifest of the `coinbase` provider (card 2.8, ADR-0019): the public market data of
// Coinbase Exchange, with no API key and no account. The editor reads it: it imports only
// `sdk/manifest`, `capabilities` and `types`, never network code (ADR-0011).
//
// Quota [PROPOSED, ADR-0019 row "Quota of the manifest", ADR-0024]: each run makes 3 requests
// (candles of 5 min, 1 h and 6 h) and each request uses one unit (card 2.7), so 90 units are 30
// runs in one minute. The scheduler plans one unit for each run, so the first runs of all the
// price keys of a dashboard (at most about 25 tiles of the minimum size on 800×480) can start
// together with no `rate_limited`. 90 requests in one minute are 1.5 requests/s; the public limit
// of the service is 10 requests/s for each IP address. The
// `maxAgeMs` of the widget, not this value, sets the usual interval (about 11.5 min for `price`
// on the HAT (E)).

export const manifest = defineProviderManifest({
  id: 'coinbase',
  name: { es: 'Coinbase', en: 'Coinbase' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['api.exchange.coinbase.com'],
  quota: { perMinute: 90 },
  provides: [marketQuote],
});
