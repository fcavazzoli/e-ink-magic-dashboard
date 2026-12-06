import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { encode } from 'fast-png';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { defineWidget, slot, z, type AnyWidget } from '@magicdashboard/sdk/widget';
import { compareImages, decodePng, encodeRgbaPng } from './image.js';
import { checkGoldenImage, testGoldens } from './golden.js';
import type { MigrationFixture } from './migrations.js';
import { createWidgetKit, type WidgetKit } from './widget.js';
import { testWidget } from './widget-kit.js';

// Card 1.35: the widget kit finds a widget that breaks with the minimal example, a missing glyph
// and a color outside the theme, and tests the migrations with a fixture of the previous version.
// The widgets of this file are broken on purpose.

const size = { min: { w: 160, h: 90 }, default: { w: 200, h: 100 }, max: { w: 320, h: 160 } };

type Quote = z.output<typeof marketQuote.data>;

/** A test widget of `market.quote` whose text comes from `text` (in `fg` unless `color` is given). */
const quoteWidget = (id: string, text: (quote: Quote) => string, color?: string, extra: Partial<AnyWidget> = {}): AnyWidget =>
  defineWidget({
    id,
    version: 1,
    name: { es: id, en: id },
    data: { quote: slot(marketQuote) },
    config: z.object({ changeWindow: z.enum(['1h', '24h', '7d']).default('24h') }),
    size,
    freshness: { maxAgeMs: 60_000 },
    render: ({ data, size: tile, theme }) => ({
      type: 'div',
      props: {
        style: { display: 'flex', width: tile.w, height: tile.h, backgroundColor: theme.colors.bg, color: color ?? theme.colors.fg },
        children: text((data.quote as { value: Quote }).value),
      },
      key: null,
    }),
    ...extra,
  }) as unknown as AnyWidget;

const good = quoteWidget('good', (quote) => `${quote.symbol} ${quote.price}`);

let kit: WidgetKit;
let tmp: string;
beforeAll(async () => {
  kit = await createWidgetKit();
  tmp = await mkdtemp(join(tmpdir(), 'kit-'));
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const noFixtures = new Map<number, MigrationFixture>();

describe('widget kit: the cases', () => {
  it('finds no problem in a widget that draws each example and state', async () => {
    const report = await testWidget(good, { kit, fixtures: noFixtures });
    expect(report.problems).toEqual([]);
    // Both examples at the three sizes and the four states, in two locales.
    expect(report.cases).toHaveLength(2 * (2 * 3 + 4));
    expect(report.cases).toContain('minimal@min/en-US');
    expect(report.cases).toContain('unbound@default/es-AR');
  });

  it('finds a widget that breaks with the minimal example (no 24h change), and only in those cases', async () => {
    const broken = quoteWidget('breaks-minimal', (quote) => `${(quote.change['24h'] as number).toFixed(2)} %`);
    const { problems } = await testWidget(broken, { kit, fixtures: noFixtures });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every((problem) => problem.kind === 'render-failed' && problem.case.startsWith('minimal@'))).toBe(true);
    expect(problems.map((problem) => problem.case)).toContain('minimal@default/en-US');
  });

  it('finds a missing glyph with the check of the renderer', async () => {
    const snowman = quoteWidget('snowman', (quote) => `${quote.symbol} ☃`);
    const { problems } = await testWidget(snowman, { kit, fixtures: noFixtures });
    expect(problems).toContainEqual({ kind: 'missing-glyph', case: 'full@default/en-US', detail: '"☃" (U+2603) is not in the fonts' });
    expect(problems.every((problem) => problem.kind === 'missing-glyph')).toBe(true);
  });

  it('finds a color outside the theme with the check of the renderer', async () => {
    const offTheme = quoteWidget('off-theme', (quote) => quote.symbol, '#123456');
    const { problems } = await testWidget(offTheme, { kit, fixtures: noFixtures });
    expect(problems).toContainEqual({ kind: 'off-theme-color', case: 'full@min/es-AR', detail: 'div color: #123456 is not a theme color' });
    // The standard tiles of the SDK (loading, error, unbound) do not call `render`: only the cases with data fail.
    expect(new Set(problems.map((problem) => problem.case.split('@')[0]))).toEqual(new Set(['full', 'minimal', 'stale']));
  });
});

describe('widget kit: a config with a required field', () => {
  /** A widget whose config has no default: `{}` does not parse. */
  const repoWidget = defineWidget({
    id: 'repo',
    version: 1,
    name: { es: 'repo', en: 'repo' },
    data: { quote: slot(marketQuote) },
    config: z.object({ repo: z.string() }),
    size,
    freshness: { maxAgeMs: 60_000 },
    render: ({ config, size: tile, theme }) => ({
      type: 'div',
      props: { style: { display: 'flex', width: tile.w, height: tile.h, backgroundColor: theme.colors.bg, color: theme.colors.fg }, children: config.repo },
      key: null,
    }),
  }) as unknown as AnyWidget;

  it('fails each case without a config, and passes with the config that the test gives', async () => {
    const without = await testWidget(repoWidget, { kit, fixtures: noFixtures });
    expect(without.problems).toHaveLength(without.cases.length);
    expect(without.problems.every((problem) => problem.kind === 'render-failed')).toBe(true);
    expect((await testWidget(repoWidget, { kit, fixtures: noFixtures, config: { repo: 'a/b' } })).problems).toEqual([]);
  });

  it('draws the golden cases with the config that the test gives', async () => {
    const dir = pathToFileURL(join(tmp, 'repo-golden/'));
    const diffDir = pathToFileURL(join(tmp, 'repo-diff/'));
    const report = await testGoldens(repoWidget, { dir, diffDir, kit, mode: 'compare', config: { repo: 'a/b' } });
    expect(report.problems.map((problem) => problem.kind)).toEqual(Array(6).fill('golden-missing'));
  });
});

describe('widget kit: the migrations', () => {
  // Version 2 renames the config field `window` (version 1) to `changeWindow`.
  const renamed = (old: { config: unknown; bindings: unknown }) => {
    const { window, ...rest } = old.config as Record<string, unknown>;
    return { config: { ...rest, changeWindow: window }, bindings: old.bindings };
  };
  const v2 = (migrations?: AnyWidget['migrations']) => quoteWidget('migrated', (quote) => quote.symbol, undefined, { version: 2, ...(migrations === undefined ? {} : { migrations }) });
  const v1Fixture: MigrationFixture = { config: { window: '7d' }, bindings: { quote: { providerId: 'mock:market.quote', query: { symbol: 'ETH' } } } };

  it('passes a version 2 with its migration and a fixture of version 1', async () => {
    const { problems } = await testWidget(v2({ 2: renamed }), { kit, fixtures: new Map([[1, v1Fixture]]) });
    expect(problems).toEqual([]);
  });

  it('finds a version 2 without a migration', async () => {
    const { problems } = await testWidget(v2(), { kit, fixtures: new Map([[1, v1Fixture]]) });
    expect(problems.map((problem) => problem.kind)).toEqual(['missing-migration']);
  });

  it('finds a version 2 without a fixture of the previous version', async () => {
    const { problems } = await testWidget(v2({ 2: renamed }), { kit, fixtures: noFixtures });
    expect(problems).toEqual([{ kind: 'missing-fixture', case: 'v1', detail: 'migrated is at version 2 but has no fixtures/v1.json' }]);
  });

  it('finds a migration that gives a config that the widget does not accept', async () => {
    const wrong = await testWidget(v2({ 2: () => ({ config: { changeWindow: '30d' }, bindings: {} }) }), { kit, fixtures: new Map([[1, v1Fixture]]) });
    expect(wrong.problems.map((problem) => [problem.kind, problem.case])).toEqual([['migration-invalid', 'fixtures/v1.json']]);
  });

  it('finds a migration that gives bindings of a slot that does not exist, or a query of a different capability', async () => {
    const slotRenamed = await testWidget(v2({ 2: (old) => ({ config: renamed(old).config, bindings: { price: (old.bindings as Record<string, unknown>)['quote'] } }) }), {
      kit,
      fixtures: new Map([[1, v1Fixture]]),
    });
    expect(slotRenamed.problems.map((problem) => problem.detail)).toEqual(['the binding "price" is not a slot of the widget']);
    const badQuery = await testWidget(v2({ 2: (old) => ({ config: renamed(old).config, bindings: { quote: { providerId: 'x', query: { city: 'Rosario' } } } }) }), {
      kit,
      fixtures: new Map([[1, v1Fixture]]),
    });
    expect(badQuery.problems.map((problem) => problem.detail)).toEqual(['the query of "quote" is not a query of market.quote']);
  });

  it('finds a migration that throws', async () => {
    const throwing = v2({
      2: () => {
        throw new Error('no window');
      },
    });
    const { problems } = await testWidget(throwing, { kit, fixtures: new Map([[1, v1Fixture]]) });
    expect(problems).toEqual([{ kind: 'migration-failed', case: 'fixtures/v1.json', detail: 'migrations[2] threw: no window' }]);
  });

  it('finds a migration that gives a many slot more bindings than its max', async () => {
    const list = quoteWidget('list', (quote) => quote.symbol, undefined, { version: 2, data: { quotes: slot(marketQuote, { many: true, max: 3 }) } as AnyWidget['data'] });
    const binding = { providerId: 'mock:market.quote', query: { symbol: 'ETH' } };
    const five = () => ({ config: {}, bindings: { quotes: Array(5).fill(binding) } });
    const { problems } = await testWidget({ ...list, migrations: { 2: five } } as AnyWidget, { kit, fixtures: new Map([[1, { config: {}, bindings: {} }]]) });
    expect(problems.filter((problem) => problem.kind.startsWith('migration'))).toEqual([
      { kind: 'migration-invalid', case: 'fixtures/v1.json', detail: 'the binding "quotes" has 5 items, more than the max of 3' },
    ]);
  });

  it('names the fixture file that is not JSON, and does not throw', async () => {
    const dir = pathToFileURL(join(tmp, 'broken-json/'));
    await mkdir(join(tmp, 'broken-json', 'fixtures'), { recursive: true });
    await writeFile(join(tmp, 'broken-json', 'fixtures', 'v1.json'), '{"config":{},}');
    const { problems } = await testWidget(v2({ 2: renamed }), { kit, dir });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: 'migration-invalid', case: 'fixtures' });
    expect(problems[0]?.detail).toContain('broken-json/fixtures/v1.json is not JSON');
  });

  it('reads the fixtures from the fixtures/ folder of the widget', async () => {
    const dir = pathToFileURL(join(tmp, 'migrated/'));
    await rm(join(tmp, 'migrated'), { recursive: true, force: true });
    await mkdir(join(tmp, 'migrated', 'fixtures'), { recursive: true });
    await writeFile(join(tmp, 'migrated', 'fixtures', 'v1.json'), JSON.stringify(v1Fixture));
    expect((await testWidget(v2({ 2: renamed }), { kit, dir })).problems).toEqual([]);
  });
});

describe('golden images', () => {
  const solid = (width: number, height: number, value: number) => ({ width, height, rgba: new Uint8Array(width * height * 4).fill(value) });

  it('accepts up to 0.1 % of different pixels and no more', () => {
    const expected = solid(100, 20, 255);
    const oneDifferent = solid(100, 20, 255);
    oneDifferent.rgba[0] = 0;
    const threeDifferent = solid(100, 20, 255);
    for (const pixel of [0, 1, 2]) threeDifferent.rgba[pixel * 4 + 1] = 254;
    // 2 000 pixels: 2 different pixels is the limit.
    expect(compareImages(expected, oneDifferent)).toMatchObject({ differentPixels: 1, pass: true });
    expect(compareImages(expected, threeDifferent)).toMatchObject({ differentPixels: 3, pass: false });
    expect(compareImages(expected, solid(100, 21, 255))).toMatchObject({ sameSize: false, pass: false });
  });

  it('finds a missing golden file and a changed widget, and writes the actual image and a visual diff', async () => {
    const dir = pathToFileURL(join(tmp, 'golden/'));
    const diffDir = pathToFileURL(join(tmp, 'diff/'));
    const missing = await testGoldens(good, { dir, diffDir, kit, mode: 'compare' });
    expect(missing.problems.map((problem) => problem.kind)).toEqual(Array(6).fill('golden-missing'));
    expect((await readdir(diffDir)).sort()).toEqual(['error', 'full', 'loading', 'minimal', 'stale', 'unbound'].map((name) => `${name}.actual.png`));

    // The actual images become the golden images: the comparison passes and leaves no diff.
    await mkdir(join(tmp, 'golden', '__golden__'), { recursive: true });
    for (const name of missing.cases) await writeFile(join(tmp, 'golden', '__golden__', `${name}.png`), await readFile(new URL(`${name}.actual.png`, diffDir)));
    const same = await testGoldens(good, { dir, diffDir, kit, mode: 'compare' });
    expect(same.problems).toEqual([]);
    expect(same.ratios['full']).toBe(0);
    await expect(readdir(diffDir)).rejects.toThrow();

    // A widget that draws a different text fails, and the diff shows the different pixels in red.
    const changed = quoteWidget('good', (quote) => `${quote.symbol} ${quote.price + 1}`);
    const different = await testGoldens(changed, { dir, diffDir, kit, mode: 'compare' });
    expect(different.problems.map((problem) => [problem.kind, problem.case])).toEqual([
      ['golden-different', 'full'],
      ['golden-different', 'minimal'],
      ['golden-different', 'stale'],
    ]);
    const diff = decodePng(await readFile(new URL('full.diff.png', diffDir)));
    expect(diff.width).toBe(200);
    let red = 0;
    for (let i = 0; i < diff.rgba.length; i += 4) if (diff.rgba[i] === 255 && diff.rgba[i + 1] === 0 && diff.rgba[i + 2] === 0) red++;
    expect(red).toBeGreaterThan(0);
  });

  it('reports a case that does not draw and a golden file that does not decode, and compares the other cases', async () => {
    const dir = pathToFileURL(join(tmp, 'golden-broken/'));
    const diffDir = pathToFileURL(join(tmp, 'golden-broken-diff/'));
    const first = await testGoldens(good, { dir, diffDir, kit, mode: 'compare' });
    await mkdir(join(tmp, 'golden-broken', '__golden__'), { recursive: true });
    for (const name of first.cases) await writeFile(join(tmp, 'golden-broken', '__golden__', `${name}.png`), await readFile(new URL(`${name}.actual.png`, diffDir)));
    // An optimizer wrote full.png again as a grayscale PNG.
    await writeFile(join(tmp, 'golden-broken', '__golden__', 'full.png'), encode({ width: 200, height: 100, data: new Uint8Array(200 * 100).fill(255), channels: 1, depth: 8 }));
    // The widget throws only with the minimal example (no 24h change).
    const breaksMinimal = quoteWidget('good', (quote) => {
      if (quote.change['24h'] === undefined) throw new TypeError('no 24h change');
      return `${quote.symbol} ${quote.price}`;
    });
    const report = await testGoldens(breaksMinimal, { dir, diffDir, kit, mode: 'compare' });
    expect(report.problems.map((problem) => [problem.kind, problem.case])).toEqual([
      ['golden-different', 'full'],
      ['render-failed', 'minimal'],
    ]);
    expect(report.problems[0]?.detail).toContain('does not decode');
    expect(report.ratios['stale']).toBe(0);
  });

  it.skipIf(existsSync('/.dockerenv'))('refuses to make the golden images outside the container', async () => {
    await expect(testGoldens(good, { dir: pathToFileURL(join(tmp, 'golden/')), kit, mode: 'update' })).rejects.toThrow(/pnpm golden:update/);
  });

  it('compares nothing for one image when the environment says MAGICDASHBOARD_GOLDEN=skip, but refuses an explicit skip mode', async () => {
    const image = { width: 2, height: 2, rgba: new Uint8Array(16).fill(255) };
    const goldenDir = pathToFileURL(join(tmp, 'single-skip/__golden__/'));
    const diffDir = pathToFileURL(join(tmp, 'single-skip-diff/'));
    vi.stubEnv('MAGICDASHBOARD_GOLDEN', 'skip');
    try {
      // The golden file does not exist: a comparison would be a problem and would write the diff.
      await expect(checkGoldenImage(image, { name: 'frame', goldenDir, diffDir })).resolves.toEqual({ skipped: true });
      await expect(readdir(diffDir)).rejects.toThrow();
      await expect(checkGoldenImage(image, { name: 'frame', goldenDir, diffDir, mode: 'skip' as never })).rejects.toThrow(RangeError);
    } finally {
      vi.unstubAllEnvs();
    }
    const compared = await checkGoldenImage(image, { name: 'frame', goldenDir, diffDir, mode: 'compare' });
    expect(compared.problem?.kind).toBe('golden-missing');
  });

  it('encodes and decodes an RGBA PNG without a change', () => {
    const image = { width: 3, height: 2, rgba: Uint8Array.from({ length: 24 }, (_, i) => i * 10) };
    expect(decodePng(encodeRgbaPng(image))).toEqual(image);
  });
});
