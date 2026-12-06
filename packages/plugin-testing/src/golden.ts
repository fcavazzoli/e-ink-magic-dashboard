import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import type { Tile } from '@magicdashboard/types';
import { goldenCases, type NamedCase } from './cases.js';
import { compareImages, decodePng, encodeRgbaPng, GOLDEN_TOLERANCE, type RgbaImage } from './image.js';
import { messageOf, type KitProblem } from './problems.js';
import { createWidgetKit, type WidgetKit } from './widget.js';

// The golden images of a widget (ADR-0011, card 1.35) [PROPOSED, ADR-0018]: the files
// `__golden__/<case>.png` of the widget folder. `pnpm golden:update` makes them in the pinned
// container (tools/golden/run.ts); a comparison that fails writes a visual diff to `.golden-diff/`
// in the repo root.

/** The environment variable that selects the golden mode. `tools/golden/run.ts` sets it in the container. */
export const GOLDEN_MODE_VARIABLE = 'MAGICDASHBOARD_GOLDEN';

/**
 * `compare`: compare with the files (the default). `update`: write the files again; only in the
 * container. `skip`: no golden comparison.
 */
export type GoldenMode = 'compare' | 'update' | 'skip';

/** The folder of the visual diffs, in the repo root. It is in `.gitignore`. */
export const GOLDEN_DIFF_FOLDER = '.golden-diff';

/** The golden mode of the environment. An unknown value throws, so a typo never skips the comparison. */
export const goldenModeOf = (env: Readonly<Record<string, string | undefined>> = process.env): GoldenMode => {
  const value = env[GOLDEN_MODE_VARIABLE] ?? 'compare';
  if (value === 'compare' || value === 'update' || value === 'skip') return value;
  throw new RangeError(`${GOLDEN_MODE_VARIABLE}=${value}: use compare, update or skip`);
};

/** `true` in a Docker container (`/.dockerenv`). The golden files are made only there. */
const inContainer = (): boolean => existsSync('/.dockerenv');

/** The repo root: the first folder above `dir` with `pnpm-workspace.yaml`. */
export const repoRootOf = (dir: URL): URL => {
  for (let folder = new URL('./', dir); ; folder = new URL('../', folder)) {
    if (existsSync(new URL('pnpm-workspace.yaml', folder))) return folder;
    if (folder.pathname === '/') throw new Error(`No pnpm-workspace.yaml above ${dir.pathname}`);
  }
};

/**
 * The folder of a widget: `packages/widgets/src/<id>/` in the repo of the current folder (Vitest
 * runs the tests of a package in its folder). A widget test has no Node types, so the kit finds
 * the folder from the id.
 */
export const widgetDirOf = (widget: AnyWidget, cwd: string = process.cwd()): URL =>
  new URL(`packages/widgets/src/${widget.id}/`, repoRootOf(pathToFileURL(`${cwd}/`)));

export type TestGoldensOptions = {
  /** The widget folder. Default: `widgetDirOf(widget)`. */
  readonly dir?: URL;
  /** Default: `goldenModeOf(process.env)`. */
  readonly mode?: GoldenMode;
  /** Default: `.golden-diff/<widget id>/` in the repo root. */
  readonly diffDir?: URL;
  readonly tolerance?: number;
  readonly kit?: WidgetKit;
  /**
   * The config of the cases of `goldenCases`. Default: `{}` (the schema adds its defaults). A
   * widget whose config has a required field gives a valid config here.
   */
  readonly config?: unknown;
  /**
   * More golden cases of the widget, after the cases of `goldenCases` (for example the data of a
   * frame that a server test compares with the same file). Each name must be new.
   */
  readonly extraCases?: readonly (Omit<NamedCase, 'kind'> & { readonly kind?: NamedCase['kind'] })[];
};

export type GoldenReport = {
  readonly mode: GoldenMode;
  /** The names of the golden cases. */
  readonly cases: readonly string[];
  /** For each case that was compared: the part of the pixels that are different. */
  readonly ratios: Readonly<Record<string, number>>;
  readonly problems: readonly KitProblem[];
};

/**
 * Draws the golden cases of a widget (each kind of case at the default size, in `en-US`, at
 * `kitNow`) and compares each tile with `__golden__/<case>.png`. A golden file that does not
 * exist, a different size or more than `tolerance` (0.1 %) of different pixels is a problem; for
 * each one, `<case>.actual.png` and (for the same size) `<case>.diff.png` go to the diff folder.
 * In `update` mode it writes the files and compares nothing; outside a container it throws.
 */
export const testGoldens = async (widget: AnyWidget, options: TestGoldensOptions = {}): Promise<GoldenReport> => {
  const mode = options.mode ?? goldenModeOf();
  const cases: Omit<NamedCase, 'kind'>[] = [...goldenCases(widget, options.config ?? {}), ...(options.extraCases ?? [])];
  const names = cases.map((testCase) => testCase.name);
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated !== undefined) throw new RangeError(`The golden case "${repeated}" is there two times`);
  if (mode === 'skip') return { mode, cases: names, ratios: {}, problems: [] };
  if (mode === 'update' && !inContainer()) {
    throw new Error('The golden images are made only in the container: run `pnpm golden:update`');
  }
  const kit = options.kit ?? (await createWidgetKit());
  const dir = options.dir ?? widgetDirOf(widget);
  const goldenDir = new URL('__golden__/', dir);
  const diffDir = options.diffDir ?? new URL(`${GOLDEN_DIFF_FOLDER}/${widget.id}/`, repoRootOf(dir));
  const tolerance = options.tolerance ?? GOLDEN_TOLERANCE;
  const problems: KitProblem[] = [];
  const ratios: Record<string, number> = {};
  // The diffs of an earlier run of this widget go away, so the folder shows only this run.
  await rm(diffDir, { recursive: true, force: true });

  for (const testCase of cases) {
    let tile: Tile;
    try {
      ({ tile } = await kit.render(widget, testCase));
    } catch (error) {
      // The other cases are still compared (or written).
      problems.push({ kind: 'render-failed', case: testCase.name, detail: messageOf(error) });
      continue;
    }
    const actual: RgbaImage = { width: tile.w, height: tile.h, rgba: tile.rgba };
    const result = await checkGoldenImage(actual, { name: testCase.name, goldenDir, diffDir, mode, tolerance });
    if (result.ratio !== undefined) ratios[testCase.name] = result.ratio;
    if (result.problem !== undefined) problems.push(result.problem);
  }
  return { mode, cases: names, ratios, problems };
};

export type CheckGoldenImageOptions = {
  /** The name of the image: the golden file is `<goldenDir>/<name>.png`. */
  readonly name: string;
  /** The folder of the golden file, for example `__golden__/` of a widget. */
  readonly goldenDir: URL;
  /** The folder of `<name>.actual.png` and `<name>.diff.png` when the comparison fails. */
  readonly diffDir: URL;
  /**
   * `compare` or `update`. Default: `goldenModeOf(process.env)`; when that is `skip`, the function
   * compares nothing and returns `{ skipped: true }`.
   */
  readonly mode?: Exclude<GoldenMode, 'skip'>;
  readonly tolerance?: number;
};

export type GoldenImageResult = {
  /** `true` when the default mode of the environment is `skip` (`MAGICDASHBOARD_GOLDEN=skip`): nothing was compared. */
  readonly skipped?: true;
  /** The part of the pixels that are different (only for a comparison of two images of the same size). */
  readonly ratio?: number;
  /** The problem, if the comparison failed. */
  readonly problem?: KitProblem;
};

/**
 * Compares one image with its golden file `<goldenDir>/<name>.png`, with the rules of the kit
 * (card 1.35): a file that does not exist, that does not decode, of a different size or with more
 * than `tolerance` (0.1 %) of different pixels is a problem, and `<name>.actual.png` and (same
 * size) `<name>.diff.png` go to `diffDir`. In `update` mode it writes the golden file and compares
 * nothing; outside a container it throws. The widget golden images (`testGoldens`) and the frame
 * golden image of the E2E test (card 1.38) use it [PROPOSED, ADR-0018].
 */
export const checkGoldenImage = async (actual: RgbaImage, options: CheckGoldenImageOptions): Promise<GoldenImageResult> => {
  const { name, goldenDir, diffDir } = options;
  const mode: GoldenMode = options.mode ?? goldenModeOf();
  // The escape hatch of a host that draws different pixels (ADR-0018, row "Golden comparison on the host").
  if (mode === 'skip' && options.mode === undefined) return { skipped: true };
  if (mode !== 'compare' && mode !== 'update') throw new RangeError(`checkGoldenImage: the mode ${String(mode)} compares nothing`);
  const tolerance = options.tolerance ?? GOLDEN_TOLERANCE;
  const file = new URL(`${name}.png`, goldenDir);
  if (mode === 'update') {
    if (!inContainer()) throw new Error('The golden images are made only in the container: run `pnpm golden:update`');
    await mkdir(goldenDir, { recursive: true });
    await writeFile(file, encodeRgbaPng(actual));
    return {};
  }
  // The diff files of an earlier run of this image go away.
  for (const suffix of ['actual', 'diff']) await rm(new URL(`${name}.${suffix}.png`, diffDir), { force: true });
  const writeDiff = async (files: Record<string, RgbaImage>) => {
    await mkdir(diffDir, { recursive: true });
    for (const [suffix, image] of Object.entries(files)) await writeFile(new URL(`${name}.${suffix}.png`, diffDir), encodeRgbaPng(image));
  };

  let bytes: Uint8Array;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ENOENT') throw error;
    await writeDiff({ actual });
    return { problem: { kind: 'golden-missing', case: name, detail: `__golden__/${name}.png does not exist: run \`pnpm golden:update\`` } };
  }
  let expected: RgbaImage;
  try {
    expected = decodePng(bytes);
  } catch (error) {
    // For example a palette PNG that an optimizer wrote: `pnpm golden:update` writes it again.
    await writeDiff({ actual });
    return { problem: { kind: 'golden-different', case: name, detail: `__golden__/${name}.png does not decode (${messageOf(error)}): run \`pnpm golden:update\`` } };
  }
  const comparison = compareImages(expected, actual, tolerance);
  if (!comparison.sameSize) {
    await writeDiff({ actual });
    return {
      problem: {
        kind: 'golden-different',
        case: name,
        detail: `the size is ${comparison.actual.width}×${comparison.actual.height}, the golden image is ${comparison.expected.width}×${comparison.expected.height}`,
      },
    };
  }
  if (comparison.pass) return { ratio: comparison.ratio };
  await writeDiff({ actual, diff: comparison.diff });
  return {
    ratio: comparison.ratio,
    problem: {
      kind: 'golden-different',
      case: name,
      detail: `${comparison.differentPixels} of ${comparison.totalPixels} pixels are different (${(comparison.ratio * 100).toFixed(3)} %, the tolerance is ${(tolerance * 100).toFixed(1)} %): see ${diffDir.pathname}`,
    },
  };
};
