// Display: types that core (coordinator) and display (profiles and adapters) share
export type DisplayCapabilities =
  | { partial: false }
  | { partial: { alignX: number; alignW: number; maxWindows: 1 } }; // future (ADR-0017)
export type RefreshPolicy = {
  minIntervalMs: number; // between full refreshes
  maintenanceEveryMs?: number; // forced refresh if this time passes with no refresh
  maxPartialsBeforeFull: number; // 0 = full refresh only
  minPartialIntervalMs?: number; // future
};
export type PresentRequest = { mode: 'full'; bytes: Uint8Array };
// future, additive: | { mode: 'partial'; region: Rect; bytes: Uint8Array }
