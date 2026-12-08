// What the kit finds (card 1.35). A test of a plugin expects an empty list: the list in the
// failure message says which case failed and why.

export type KitProblemKind =
  // Widget kit.
  | 'render-failed'
  | 'missing-glyph'
  | 'off-theme-color'
  // A text that the panel does not show in full [PROPOSED, ADR-0024].
  | 'text-layout'
  | 'missing-migration'
  | 'migration-out-of-range'
  | 'missing-fixture'
  | 'migration-failed'
  | 'migration-invalid'
  | 'golden-missing'
  | 'golden-different'
  // Provider kit.
  | 'host-not-allowed'
  | 'url-not-allowed'
  | 'recording-unused'
  | 'recording-missing'
  | 'data-invalid'
  | 'error-not-normalized'
  // Plugin check (registry snapshot).
  | 'widget-removed'
  | 'version-decreased'
  | 'provider-removed'
  | 'capability-removed'
  | 'snapshot-outdated';

/** One problem that the kit found. `case` names the case, the file or the plugin. */
export type KitProblem = { readonly kind: KitProblemKind; readonly case: string; readonly detail: string };

/** The text of a thrown value, for the `detail` of a problem. */
export const messageOf = (error: unknown): string => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));
