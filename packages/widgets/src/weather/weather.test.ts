import { describe, expect, it } from 'vitest';
import { weatherCurrent, weatherConditions } from '@magicdashboard/capabilities';
import { createWidgetKit, ctxAt, okSlot, testGoldens, testWidget } from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import weatherWidget from './index.js';

// The `weather` widget (card 2.9). The kit draws each example, size and state; the tests below
// check what a person sees on the tile.

const widget: AnyWidget = weatherWidget;
const { examples } = weatherCurrent;

describe('weather content', () => {
  it('shows the rounded temperature with its unit, the condition and the high and the low of today', async () => {
    const kit = await createWidgetKit();
    const shown = await kit.render(widget, { data: { weather: okSlot(examples.full) }, size: widget.size.default });
    expect(shown.texts).toEqual(expect.arrayContaining(['21°C', 'Partly cloudy', 'H 25°', 'L 14°']));
  });

  it('shows °F for imperial data', async () => {
    const kit = await createWidgetKit();
    const shown = await kit.render(widget, {
      data: { weather: okSlot({ ...examples.full, temperature: 70.6, units: 'imperial' }) },
      size: widget.size.default,
    });
    expect(shown.texts).toContain('71°F');
  });

  it('shows a temperature just below zero as 0°, not -0°, and a negative one with a minus sign', async () => {
    const kit = await createWidgetKit();
    const at = async (temperature: number) =>
      (await kit.render(widget, { data: { weather: okSlot({ ...examples.minimal, temperature }) }, size: widget.size.default })).texts;
    expect(await at(-0.4)).toContain('0°C');
    expect(await at(-7.6)).toContain('-8°C');
  });

  it('shows no high and low line when the data has no forecast of today', async () => {
    const kit = await createWidgetKit();
    const shown = await kit.render(widget, { data: { weather: okSlot(examples.minimal) }, size: widget.size.default });
    expect(shown.texts.some((text) => text.startsWith('H ') || text.startsWith('L '))).toBe(false);
  });

  it('shows the label only when the user set one', async () => {
    const kit = await createWidgetKit();
    const input = { data: { weather: okSlot(examples.full) }, size: widget.size.default };
    expect((await kit.render(widget, { ...input, config: { label: 'Buenos Aires' } })).texts).toContain('Buenos Aires');
    expect((await kit.render(widget, input)).texts).not.toContain('Buenos Aires');
  });

  it('writes the condition and the high and the low in Spanish for an es locale', async () => {
    const kit = await createWidgetKit();
    const shown = await kit.render(widget, { data: { weather: okSlot(examples.full) }, size: widget.size.default, ctx: ctxAt({ locale: 'es-AR' }) });
    expect(shown.texts).toEqual(expect.arrayContaining(['Parcialmente nublado', 'Máx 25°', 'Mín 14°']));
  });

  it.each(weatherConditions.flatMap((condition) => [[condition, true] as const, [condition, false] as const]))(
    'draws %s (day: %s) at the minimum size with only theme colors and font glyphs',
    async (condition, isDay) => {
      const kit = await createWidgetKit();
      const shown = await kit.render(widget, { data: { weather: okSlot({ ...examples.full, condition, isDay }) }, size: widget.size.min });
      expect(shown.missingGlyphs).toEqual([]);
      expect(shown.offThemeColors).toEqual([]);
    },
  );

  it('draws a different icon for each condition, and a moon in place of the sun at night', async () => {
    const kit = await createWidgetKit();
    // The pixels of the left 40 % of the tile: the icon is there, the texts are on the right.
    const pixelsOf = async (condition: (typeof weatherConditions)[number], isDay: boolean) => {
      const { tile } = await kit.render(widget, { data: { weather: okSlot({ ...examples.minimal, condition, isDay }) }, size: widget.size.default });
      const columns = Math.floor(tile.w * 0.4);
      const rows = Array.from({ length: tile.h }, (_, y) => tile.rgba.subarray(y * tile.w * 4, (y * tile.w + columns) * 4).join(','));
      return rows.join('');
    };
    const icons = new Set(await Promise.all(weatherConditions.map((condition) => pixelsOf(condition, true))));
    expect(icons.size).toBe(weatherConditions.length);
    expect(await pixelsOf('clear', false)).not.toBe(await pixelsOf('clear', true));
  });
});

describe('weather with the widget kit', () => {
  it('draws each example, size and state without a failure, a missing glyph or a color outside the theme; the migrations pass', async () => {
    const report = await testWidget(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);

  // `pnpm golden:update` makes the golden images in the pinned container.
  it('matches its golden images (full, minimal, loading, stale, error, unbound)', async () => {
    const report = await testGoldens(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);
});
