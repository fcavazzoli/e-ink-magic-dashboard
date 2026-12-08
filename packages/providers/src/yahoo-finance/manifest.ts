import { marketQuote } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth, z } from '@magicdashboard/sdk/manifest';

// The manifest of the `yahoo-finance` provider [PROPOSED, ADR-0027]: the chart endpoint of Yahoo
// Finance, with no API key and no account, for stocks, ETFs, indexes, commodities (futures) and
// currencies. The endpoint is not documented and its terms do not permit automated use: it can
// change or stop without notice. The owner accepted this risk for a home device (2026-12-08).
// The editor reads this file: it imports only `sdk/manifest`, `capabilities` and `types`, never
// network code (ADR-0011).
//
// Quota [PROPOSED, ADR-0027]: Yahoo states no limit for this endpoint. Each run makes one request.
// 30 requests in one minute let the first runs of a full watchlist (8 rows) and some `price`
// tiles start together; the `maxAgeMs` of the widget (15 min), not this value, sets the usual interval.

export const manifest = defineProviderManifest({
  id: 'yahoo-finance',
  name: { es: 'Yahoo Finance', en: 'Yahoo Finance' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['query1.finance.yahoo.com'],
  quota: { perMinute: 30 },
  provides: [marketQuote],
});
