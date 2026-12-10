import type { RefreshPolicy } from '@magicdashboard/types';

/**
 * The refresh policy of the HAT (E) panel (ADR-0005, ADR-0012): at least 180 s between
 * refreshes, a forced refresh every 24 h, full refresh only.
 *
 * The HAT E profile (`hatE`, card 1.7, done 2026-12-06: ADR-0018, row "HAT (E) parts of card
 * 1.7") uses it as its `refreshPolicy`. The panel simulation of the file device
 * (`simulateHatE`, card 1.13b) also uses it [PROPOSED, ADR-0018].
 */
export const hatERefreshPolicy: RefreshPolicy = Object.freeze({
  minIntervalMs: 180_000,
  maintenanceEveryMs: 24 * 3_600_000,
  maxPartialsBeforeFull: 0,
});

/**
 * The policy of the HAT (E) with the windowed refresh (ADR-0031 [PROPOSED]; tano accepted on
 * 2026-12-09 to break the 180 s minimum of AGENTS.md rule 5 for it). NOT TESTED ON THE PANEL:
 * - `minIntervalMs` 90 s from the end of a refresh: with a refresh of 20–30 s and the 10 s of
 *   coalescing, a clock with a step of 2 min gets one refresh in each step;
 * - at most 30 partial refreshes, and a partial refresh only in the hour after a full refresh
 *   (Pimoroni runs up to 59 in an hour; the vendors say a full refresh after 5): then a full one;
 * - a forced refresh every 24 h, as in `hatERefreshPolicy`.
 */
export const hatEPartialRefreshPolicy: RefreshPolicy = Object.freeze({
  minIntervalMs: 90_000,
  maintenanceEveryMs: 24 * 3_600_000,
  maxPartialsBeforeFull: 30,
  fullEveryMs: 3_600_000,
});
