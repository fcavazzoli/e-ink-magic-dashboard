// @magicdashboard/capabilities: the data contracts between widgets and providers (ADR-0011).
// Depends only on zod and @magicdashboard/types.
export { canonicalJson, defineCapability, exampleFor, snapshotKey } from './capability.js';
export type { Capability, CapabilityExamples } from './capability.js';
export { deviceInfo } from './device-info.js';
export { marketQuote } from './market-quote.js';
export { quoteWindows } from './market-quote.js';
export { sentimentBands } from './market-sentiment.js';
export { marketSentiment } from './market-sentiment.js';
export { newsHeadlines } from './news-headlines.js';
export { timeClock } from './time-clock.js';
export { weatherCurrent } from './weather-current.js';
export { weatherConditions, weatherUnits } from './weather-current.js';
export { MAX_NEWS_ITEMS, newsRegionLabels, newsRegions, newsSourceIds, newsSources, newsTopicLabels, newsTopics } from './news-headlines.js';
export type { NewsRegion, NewsSource, NewsSourceGroup, NewsSourceId, NewsTopic } from './news-headlines.js';
