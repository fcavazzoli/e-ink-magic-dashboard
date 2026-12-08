import { beforeAll, describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import {
  createWidgetKit,
  ctxAt,
  examplesOf,
  okSlot,
  sizesOf,
  staleSlot,
  testAssets,
  unsyncedCtx,
  type WidgetKit,
  testGoldens,
  testWidget,
} from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import priceWidget from './index.js';

// Card 1.11: with the `full` and `minimal` examples of `market.quote`, at the minimum, default
// and maximum sizes, `price` draws (a real render with Satori and resvg) without missing glyphs
// and only with theme colors.

const price: AnyWidget = priceWidget;
const examples = examplesOf(marketQuote);
/** The `full` example with its data type, to make variants of it. */
const fullQuote = marketQuote.data.parse(marketQuote.examples.full);
const exampleNames = ['full', 'minimal'] as const;
const locales = ['en-US', 'es-AR'];
const size = price.size.default;

/** The number of opaque pixels of an RGBA buffer with exactly the color `hex`. */
const countPixels = (rgba: Uint8Array, hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i] === r && rgba[i + 1] === g && rgba[i + 2] === b && rgba[i + 3] === 255) n++;
  return n;
};

/** For each pixel row of an RGBA tile of width `w`: true if the row has a dark pixel (text). */
const inkRows = (rgba: Uint8Array, w: number): boolean[] => {
  const rows: boolean[] = [];
  for (let start = 0; start < rgba.length; start += w * 4) {
    let ink = false;
    for (let i = start; i < start + w * 4; i += 4) if ((rgba[i] ?? 255) < 200) ink = true;
    rows.push(ink);
  }
  return rows;
};

let kit: WidgetKit;
beforeAll(async () => {
  kit = await createWidgetKit();
});

describe('price with the market.quote examples', () => {
  const cases = exampleNames.flatMap((example) =>
    sizesOf(price).flatMap(([sizeName, size]) => locales.map((locale) => ({ example, sizeName, size, locale }))),
  );

  it.each(cases)('$example at the $sizeName size in $locale: a real tile without missing glyphs or colors outside the theme', async ({ example, size, locale }) => {
    const result = await kit.render(price, { data: { quote: okSlot(examples[example]) }, size, ctx: ctxAt({ locale }) });
    expect(result.tile.w).toBe(size.w);
    expect(result.tile.h).toBe(size.h);
    expect(result.tile.rgba.length).toBe(size.w * size.h * 4);
    // The tile is not blank: the price text has pixels in `fg`.
    expect(countPixels(result.tile.rgba, kit.theme.colors.fg)).toBeGreaterThan(0);
    expect(result.missingGlyphs).toEqual([]);
    expect(result.offThemeColors).toEqual([]);
  });
});

describe('price content', () => {
  const size = price.size.default;

  it('shows the symbol and the price formatted for the locale', async () => {
    const en = await kit.render(price, { data: { quote: okSlot(examples.full) }, size, ctx: ctxAt({ locale: 'en-US' }) });
    expect(en.texts).toContain('BTC');
    expect(en.texts).toContain('$97,250.50');
    const es = await kit.render(price, { data: { quote: okSlot(examples.full) }, size, ctx: ctxAt({ locale: 'es-AR' }) });
    expect(es.texts.join(' ')).toMatch(/97\.250,50/);
  });

  it('shows the 24h change by default, with a down arrow for a fall', async () => {
    const { texts } = await kit.render(price, { data: { quote: okSlot(examples.full) }, size });
    expect(texts).toContain('▼ -1.85%');
    expect(texts).toContain('24h');
  });

  it('shows the window of the config, with an up arrow for a rise', async () => {
    const { texts } = await kit.render(price, { data: { quote: okSlot(examples.full) }, config: { changeWindow: '7d' }, size });
    expect(texts).toContain('▲ +6.3%');
    expect(texts).toContain('7d');
  });

  it.each([-0.004, 0.003, 0])('shows a change of %s that rounds to 0 without an arrow and only in muted', async (value) => {
    const quote = { ...fullQuote, change: { '24h': value } };
    for (const locale of locales) {
      const result = await kit.render(price, { data: { quote: okSlot(quote) }, size, ctx: ctxAt({ locale }) });
      const changeText = result.texts.find((text) => text.includes('%'));
      expect(changeText).toBeDefined();
      expect(changeText).not.toMatch(/[▲▼1-9]/);
      expect(countPixels(result.tile.rgba, kit.theme.colors.positive)).toBe(0);
      expect(countPixels(result.tile.rgba, kit.theme.colors.negative)).toBe(0);
    }
  });

  it('keeps the header on one line with a long symbol: the lines of the tile do not move', async () => {
    const min = price.size.min;
    const short = await kit.render(price, { data: { quote: okSlot(examples.full) }, size: min });
    const long = await kit.render(price, { data: { quote: okSlot({ ...fullQuote, symbol: 'WRAPPED STAKED ETHER TOKEN V2' }) }, size: min });
    expect(inkRows(long.tile.rgba, min.w)).toEqual(inkRows(short.tile.rgba, min.w));
    expect(long.missingGlyphs).toEqual([]);
  });

  it('shows no change line when the data has no value for the window (minimal example)', async () => {
    const { texts } = await kit.render(price, { data: { quote: okSlot(examples.minimal) }, size });
    expect(texts.some((text) => text.includes('%'))).toBe(false);
    expect(texts).not.toContain('24h');
  });

  it('draws the icon of the data only when the data has one', async () => {
    const hasImage = (tree: unknown): boolean => JSON.stringify(tree).includes('"type":"img"');
    expect(hasImage((await kit.render(price, { data: { quote: okSlot(examples.full) }, size })).tree)).toBe(true);
    expect(hasImage((await kit.render(price, { data: { quote: okSlot(examples.minimal) }, size })).tree)).toBe(false);
  });

  it('draws the header without an icon when the server could not load the image', async () => {
    const noImages = { resolve: () => null, local: testAssets.local };
    const result = await kit.render(price, { data: { quote: okSlot(examples.full) }, size, assets: noImages });
    expect(JSON.stringify(result.tree)).not.toContain('"type":"img"');
    expect(result.texts).toContain('BTC');
  });

  it('draws stale data with the stale badge and its absolute time, only in theme colors', async () => {
    const result = await kit.render(price, {
      data: { quote: staleSlot(examples.full, '2026-12-04T09:30:00Z') },
      size: price.size.min,
      ctx: ctxAt({ locale: 'en-US' }),
    });
    expect(result.texts).toContain('$97,250.50');
    expect(result.texts.join(' ')).toMatch(/Stale · 09:30/);
    expect(result.missingGlyphs).toEqual([]);
    expect(result.offThemeColors).toEqual([]);
  });

  it('draws with an unsynced clock: the price and the "time not synced" indicator, without a time', async () => {
    const result = await kit.render(price, {
      data: { quote: staleSlot(examples.full, '2026-12-04T09:30:00Z') },
      size: price.size.min,
      ctx: unsyncedCtx({ locale: 'es-AR' }),
    });
    expect(result.texts).toContain('Hora no sincronizada');
    expect(result.texts.join(' ')).not.toMatch(/09:30/);
    expect(result.missingGlyphs).toEqual([]);
    expect(result.offThemeColors).toEqual([]);
  });

  it('rejects a config with an unknown change window', async () => {
    await expect(kit.render(price, { data: { quote: okSlot(examples.full) }, config: { changeWindow: '90d' }, size })).rejects.toThrow();
  });
});

describe('price with the widget kit (card 1.35)', () => {
  it('draws each example, size and state without a failure, a missing glyph or a color outside the theme; the migrations pass', async () => {
    const report = await testWidget(price, { kit });
    expect(report.problems).toEqual([]);
  });

  it('matches its golden images (full, minimal, loading, stale, error, unbound)', async () => {
    const report = await testGoldens(price, {
      kit,
      extraCases: [
        { name: 'chart', data: { quote: okSlot(examples.full) }, config: { layout: 'chart' }, size, ctx: ctxAt() },
        { name: 'chart-7d-inverted', data: { quote: okSlot(examples.full) }, config: { layout: 'chart', changeWindow: '7d', frame: 'inverted' }, size, ctx: ctxAt() },
        { name: 'changes-rounded', data: { quote: okSlot(examples.full) }, config: { layout: 'changes', frame: 'rounded' }, size: { w: 320, h: 240 }, ctx: ctxAt() },
      ],
    });
    expect(report.problems).toEqual([]);
  });
});

describe('price layouts and frames (ADR-0024)', () => {
  const frames = ['rule', 'outline', 'rounded', 'inverted', 'none'] as const;
  const layouts = ['simple', 'chart', 'changes'] as const;

  it.each(layouts.flatMap((layout) => frames.map((frame) => ({ layout, frame }))))(
    '$layout in the $frame frame draws each example, size and state without a failure, a missing glyph or a color outside the theme',
    async (config) => {
      const report = await testWidget(price, { kit, config });
      expect(report.problems).toEqual([]);
    },
  );

  it('chart: draws the history of the window as a line in the color of its change', async () => {
    const result = await kit.render(price, { data: { quote: okSlot(examples.full) }, config: { layout: 'chart' }, size });
    const tree = JSON.stringify(result.tree);
    expect(tree).toContain('"type":"polyline"');
    // The 24h change of the full example is −1.85 %: the line is `negative`.
    expect(tree).toContain(`"stroke":"${kit.theme.colors.negative}"`);
    expect(countPixels(result.tile.rgba, kit.theme.colors.negative)).toBeGreaterThan(100);
  });

  it('chart: shows the 24h history for the 1h window, because the data has no 1h history', async () => {
    const result = await kit.render(price, { data: { quote: okSlot(examples.full) }, config: { layout: 'chart', changeWindow: '1h' }, size });
    expect(JSON.stringify(result.tree)).toContain('"type":"polyline"');
    expect(result.texts).toContain('24h');
  });

  it('chart: with no history for the window, draws the simple tile', async () => {
    const chart = await kit.render(price, { data: { quote: okSlot(examples.minimal) }, config: { layout: 'chart' }, size });
    const simple = await kit.render(price, { data: { quote: okSlot(examples.minimal) }, size });
    expect(chart.tile.rgba).toEqual(simple.tile.rgba);
  });

  it('changes: shows one line for each window of the data, with its arrow and sign', async () => {
    const { texts } = await kit.render(price, { data: { quote: okSlot(examples.full) }, config: { layout: 'changes' }, size: { w: 320, h: 240 }, ctx: ctxAt() });
    expect(texts).toEqual(expect.arrayContaining(['1h', '24h', '7d', '30d', '▲ +0.42%', '▼ -1.85%', '▲ +6.3%', '▲ +12.4%']));
  });
});
