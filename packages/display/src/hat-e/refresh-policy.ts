import type { RefreshPolicy } from '@magicdashboard/types';

/**
 * The refresh policy of the HAT (E) panel (ADR-0005, ADR-0012): at least 180 s between
 * refreshes, a forced refresh every 24 h, full refresh only.
 *
 * Only the policy exists: the HAT E profile (palette, theme, `toPalette`, `packNibbles`) is
 * deferred (ADR-0018, row "HAT (E) parts of card 1.7"). Today, only the panel simulation of
 * the file device (`simulateHatE`, card 1.13b) uses it [PROPOSED, ADR-0018].
 */
export const hatERefreshPolicy: RefreshPolicy = Object.freeze({
  minIntervalMs: 180_000,
  maintenanceEveryMs: 24 * 3_600_000,
  maxPartialsBeforeFull: 0,
});
