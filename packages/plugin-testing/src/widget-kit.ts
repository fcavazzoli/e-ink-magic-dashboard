import type { AnyWidget } from '@magicdashboard/sdk/widget';
import { checkCases, type NamedCase } from './cases.js';
import { widgetDirOf } from './golden.js';
import { checkMigrations, readFixtures, type MigrationFixtures } from './migrations.js';
import { messageOf, type KitProblem } from './problems.js';
import { createWidgetKit, type WidgetKit } from './widget.js';

// The widget kit (ADR-0011, card 1.35) [PROPOSED, ADR-0018]: one call checks a widget with all
// the cases of `checkCases` and its migrations. The golden images are in `golden.ts`.

export type TestWidgetOptions = {
  /** The widget folder, where the kit reads `fixtures/`. Default: `widgetDirOf(widget)`. */
  readonly dir?: URL;
  /** The fixtures, in place of the files of `dir` (for the tests of the kit). */
  readonly fixtures?: MigrationFixtures;
  /** A kit that the test already made (it reads the fonts one time). */
  readonly kit?: WidgetKit;
  /**
   * The config of each case. Default: `{}` (the schema adds its defaults). A widget whose config
   * has a required field gives a valid config here.
   */
  readonly config?: unknown;
};

export type WidgetReport = {
  /** The names of the cases that the kit drew. */
  readonly cases: readonly string[];
  readonly problems: readonly KitProblem[];
};

/**
 * Checks a widget (ADR-0011, "Contributor experience" item 3): with the `full` and `minimal`
 * examples of each capability at the minimum, default and maximum sizes, and with the states
 * `loading`, `stale`, `error` and `unbound`, in English and in Spanish, the widget draws (a real
 * render with Satori and resvg) without missing glyphs and only with theme colors (the checks of
 * card 1.10). Then it checks the migrations with the fixtures of the earlier versions. It never
 * throws for a problem of the widget: each problem is in the report.
 */
export const testWidget = async (widget: AnyWidget, options: TestWidgetOptions = {}): Promise<WidgetReport> => {
  const kit = options.kit ?? (await createWidgetKit());
  const problems: KitProblem[] = [];
  let cases: NamedCase[] = [];
  try {
    cases = checkCases(widget, options.config ?? {});
  } catch (error) {
    // For example a capability example that its own data schema does not accept.
    problems.push({ kind: 'render-failed', case: 'cases', detail: `the kit could not make the cases: ${messageOf(error)}` });
  }
  for (const testCase of cases) {
    try {
      const result = await kit.render(widget, testCase);
      for (const glyph of result.missingGlyphs) {
        problems.push({ kind: 'missing-glyph', case: testCase.name, detail: `"${glyph.char}" (U+${glyph.codePoint.toString(16).toUpperCase().padStart(4, '0')}) is not in the fonts` });
      }
      for (const color of result.offThemeColors) {
        problems.push({ kind: 'off-theme-color', case: testCase.name, detail: `${color.element} ${color.property}: ${color.value} is not a theme color` });
      }
      for (const text of result.textLayout) {
        problems.push({ kind: 'text-layout', case: testCase.name, detail: `${text.kind}: "${text.text}" ${text.detail}` });
      }
    } catch (error) {
      problems.push({ kind: 'render-failed', case: testCase.name, detail: messageOf(error) });
    }
  }
  let fixtures: MigrationFixtures | undefined = options.fixtures;
  if (fixtures === undefined) {
    try {
      fixtures = await readFixtures(options.dir ?? widgetDirOf(widget));
    } catch (error) {
      problems.push({ kind: 'migration-invalid', case: 'fixtures', detail: messageOf(error) });
    }
  }
  if (fixtures !== undefined) problems.push(...checkMigrations(widget, fixtures));
  return { cases: cases.map((testCase) => testCase.name), problems };
};
