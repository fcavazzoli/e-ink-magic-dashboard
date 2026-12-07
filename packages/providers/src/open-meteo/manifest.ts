import { weatherCurrent } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth, z } from '@magicdashboard/sdk/manifest';

// The manifest of the `open-meteo` provider (card 2.9, ADR-0022 [PROPOSED]): the forecast API of
// Open-Meteo, with no API key and no account. The editor reads it: it imports only
// `sdk/manifest`, `capabilities` and `types`, never network code (ADR-0011).
//
// Quota [PROPOSED, ADR-0022 row "Quota of the manifest"]: the free API permits 600 calls in one
// minute, 5,000 in one hour, 10,000 in one day and 300,000 in one month (open-meteo.com/en/terms,
// read on 2026-12-07). `ProviderQuota` has only `perMinute` and `perMonth`, so the manifest gives
// the daily limit as a rate: 6 requests in one minute are at most 8,640 in one day, 360 in one hour
// and 267,840 in 31 days, below each limit. Each run makes one request. The `maxAgeMs` of the
// widget, not this value, sets the usual interval of a key.

export const manifest = defineProviderManifest({
  id: 'open-meteo',
  name: { es: 'Open-Meteo', en: 'Open-Meteo' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['api.open-meteo.com'],
  quota: { perMinute: 6 },
  provides: [weatherCurrent],
});
