// @magicdashboard/plugin-testing: the test kit of widgets and providers (ADR-0011). Card 1.11
// adds the widget harness; card 1.35 adds the widget kit, the golden images, the provider kit
// and the plugin check [PROPOSED, ADR-0018].
export { caseKinds, checkCases, dataOf, goldenCases, goldenLocale, kitLocales, kitStaleObservedAt } from './cases.js';
export type { CaseKind, NamedCase } from './cases.js';
export { checkGoldenImage, GOLDEN_DIFF_FOLDER, GOLDEN_MODE_VARIABLE, goldenModeOf, repoRootOf, testGoldens, widgetDirOf } from './golden.js';
export type { CheckGoldenImageOptions, GoldenImageResult, GoldenMode, GoldenReport, TestGoldensOptions } from './golden.js';
export { compareImages, decodePng, encodeRgbaPng, GOLDEN_TOLERANCE } from './image.js';
export type { ImageComparison, RgbaImage } from './image.js';
export { checkMigrations, checkMigrationSteps, missingFixtures, readFixtures } from './migrations.js';
export type { MigrationFixture, MigrationFixtures } from './migrations.js';
export type { KitProblem, KitProblemKind } from './problems.js';
export { createWidgetKit, ctxAt, examplesOf, kitNow, okSlot, sizesOf, staleSlot, testAssets, testImageSrc, unsyncedCtx } from './widget.js';
export type { WidgetCase, WidgetCaseResult, WidgetKit } from './widget.js';
export { testWidget } from './widget-kit.js';
export type { TestWidgetOptions, WidgetReport } from './widget-kit.js';
export { KIT_TIMEOUT_MS, parseRecording, recordingLineSchema, REDACTED, testProvider } from './provider-kit.js';
export type { ProviderCase, ProviderCaseResult, ProviderReport, RecordingLine, TestProviderOptions } from './provider-kit.js';
export {
  checkProviderRegistry,
  checkWidgetRegistry,
  providerSnapshotOf,
  providerSnapshotSchema,
  testProviderRegistry,
  testWidgetRegistry,
  widgetSnapshotOf,
  widgetSnapshotSchema,
} from './registry-check.js';
export type { ProviderSnapshot, WidgetSnapshot } from './registry-check.js';
