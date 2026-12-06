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
