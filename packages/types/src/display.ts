// Display: types that core (coordinator) and display (profiles and adapters) share
import type { Rect } from './frame.js';

export type DisplayCapabilities =
  | { partial: false }
  // A windowed (partial) refresh (ADR-0017, ADR-0031 [PROPOSED]): x and the width of the window are
  // multiples of `alignX` and `alignW`, one window for each refresh. `fastCodes`: when each pixel
  // of the window has one of these panel codes, the adapter can use its fast mode.
  | { partial: { alignX: number; alignW: number; maxWindows: 1; maxAreaRatio: number; fastCodes?: readonly number[] } };
export type RefreshPolicy = {
  minIntervalMs: number; // between two refreshes (from the end of the last one)
  maintenanceEveryMs?: number; // forced refresh if this time passes with no refresh
  maxPartialsBeforeFull: number; // 0 = full refresh only
  minPartialIntervalMs?: number; // future
  fullEveryMs?: number; // a partial refresh is allowed only for this time after the last full refresh (ADR-0031 [PROPOSED])
};
export type PresentRequest =
  | { mode: 'full'; bytes: Uint8Array }
  // `bytes`: only the pixels of `region`, row by row, in the format of the profile (ADR-0031 [PROPOSED]).
  | { mode: 'partial'; region: Rect; bytes: Uint8Array; fast: boolean };
