import type { AnyProvider } from '@magicdashboard/sdk/provider';
import alternativeMe from './alternative-me/index.js';
import bluesky from './bluesky/index.js';
import coinbase from './coinbase/index.js';
import googleNews from './google-news/index.js';
import newsFeeds from './news-feeds/index.js';
import openMeteo from './open-meteo/index.js';
import yahooFinance from './yahoo-finance/index.js';

// The provider registry (ADR-0011): one import and one entry for each provider of `src/<id>/`, in
// alphabetical order of the id, one entry for each line. The first provider is `coinbase` (card
// 2.8); the system provider of card 1.26 is part of the server. The plugin check of card 1.35
// compares it with `plugins.snapshot.json` [PROPOSED, ADR-0018]. `pnpm gen provider <id>`
// (card 1.36) adds a new provider here and to `plugins.snapshot.json`.

/** All the providers, in alphabetical order of the id. */
export const providers: readonly AnyProvider[] = [
  alternativeMe,
  bluesky,
  coinbase,
  googleNews,
  newsFeeds,
  openMeteo,
  yahooFinance,
];
