import { beforeAll, describe, expect, it } from 'vitest';
import { weatherCurrent } from '@magicdashboard/capabilities';
import { createWidgetKit, ctxAt, okSlot, testGoldens, testWidget, unsyncedCtx, type WidgetKit } from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import rainWidget from './index.js';

// `rain` [PROPOSED, ADR-0027]: the chance of rain of the next hours, from the `hours` of `weather.current`.

const widget: AnyWidget = rainWidget;
const examples = weatherCurrent.examples;
const size = widget.size.default;
type Hours = NonNullable<(typeof examples.full)['hours']>;

/** The full example with other hours, from 12:00 UTC (the time of the kit). */
const withHours = (values: [chance: number, amount: number][]) => ({
  ...examples.full,
  hours: values.map(([chance, amount], k): Hours[number] => ({
    time: `2026-12-04T${String(12 + k).padStart(2, '0')}:00:00.000Z`,
    precipitationProbability: chance,
    precipitation: amount,
  })),
});

let kit: WidgetKit;
beforeAll(async () => {
  kit = await createWidgetKit();
});

describe('rain content', () => {
  it('says when the rain starts, the highest chance and the intensity of the wettest hour', async () => {
    const { texts } = await kit.render(widget, { data: { weather: okSlot(examples.full) }, size, config: { hourCycle: '24h' }, ctx: ctxAt({ locale: 'en-US' }) });
    expect(texts).toEqual(expect.arrayContaining(['Rain', 'Rain from 16:00', '85% · Moderate, up to 3.2 mm/h']));
  });

  it('starts at the current hour of the device: an hour that is over is not in the summary', async () => {
    const data = { weather: okSlot(withHours([[90, 8], [10, 0], [10, 0]])) };
    const atNoon = await kit.render(widget, { data, size, ctx: ctxAt({ locale: 'en-US', now: '2026-12-04T12:30:00Z' }) });
    expect(atNoon.texts).toEqual(expect.arrayContaining(['Rain now', '90% · Heavy, up to 8.0 mm/h']));
    const later = await kit.render(widget, { data, size, ctx: ctxAt({ locale: 'en-US', now: '2026-12-04T13:10:00Z' }) });
    expect(later.texts).toContain('No rain expected');
    expect(later.texts.join(' ')).not.toContain('90%');
  });

  it('with an unsynced clock starts at the first hour of the data', async () => {
    const data = { weather: okSlot(withHours([[90, 8], [10, 0]])) };
    const { texts } = await kit.render(widget, { data, size, ctx: unsyncedCtx({ locale: 'en-US' }) });
    expect(texts).toContain('Rain now');
  });

  it('a low chance is not "rain from": it says that the chance is low', async () => {
    const data = { weather: okSlot(withHours([[10, 0], [30, 0.2], [25, 0]])) };
    const { texts } = await kit.render(widget, { data, size, ctx: ctxAt({ locale: 'en-US' }) });
    expect(texts).toEqual(expect.arrayContaining(['Low chance of rain', '30% · Light, up to 0.2 mm/h']));
  });

  it('counts only the hours of the config', async () => {
    const values: [number, number][] = [...Array.from({ length: 6 }, (): [number, number] => [0, 0]), [95, 9]];
    const data = { weather: okSlot(withHours(values)) };
    const six = await kit.render(widget, { data, size, config: { hours: 6 }, ctx: ctxAt({ locale: 'en-US' }) });
    expect(six.texts).toContain('No rain expected');
    const twelve = await kit.render(widget, { data, size, config: { hours: 12, hourCycle: '24h' }, ctx: ctxAt({ locale: 'en-US' }) });
    expect(twelve.texts).toContain('Rain from 18:00');
  });

  it('writes the texts in Spanish with the name of the place, and says when the data has no hours', async () => {
    const es = await kit.render(widget, { data: { weather: okSlot(examples.full) }, size, config: { label: 'Buenos Aires', hourCycle: '24h' }, ctx: ctxAt({ locale: 'es-AR' }) });
    expect(es.texts).toEqual(expect.arrayContaining(['Buenos Aires', 'Lluvia desde las 16:00']));
    const none = await kit.render(widget, { data: { weather: okSlot(examples.minimal) }, size, ctx: ctxAt({ locale: 'en-US' }) });
    expect(none.texts).toContain('No hourly forecast');
  });

  it('draws one bar for each hour with a chance, and a heavy hour in the negative color', async () => {
    const data = { weather: okSlot(withHours([[50, 1], [80, 9], [0, 0]])) };
    const { tree } = await kit.render(widget, { data, size, ctx: ctxAt({ locale: 'en-US' }) });
    const json = JSON.stringify(tree);
    const theme = kit.theme;
    expect(json).toContain(`"backgroundColor":"${theme.colors.negative}"`);
    expect(json).toContain(`"backgroundColor":"${theme.colors.accent}"`);
  });
});

describe('rain with the widget kit', () => {
  it.each(['rule', 'outline', 'inverted'].flatMap((frame) => [6, 12, 24].map((hours) => ({ frame, hours }))))(
    '$hours hours in the $frame frame draws each example, size and state without a failure, a missing glyph, a cut text or a color outside the theme',
    async (config) => {
      const report = await testWidget(widget, { kit, config });
      expect(report.problems).toEqual([]);
    },
    60_000,
  );

  // A new widget has no golden images: this test fails with `golden-missing` until
  // `pnpm golden:update` makes them in the container. Commit the files of `__golden__/`.
  it('matches its golden images (full, minimal, loading, stale, error, unbound)', async () => {
    const report = await testGoldens(widget, {
      extraCases: [{ name: 'wide-24h', data: { weather: okSlot(examples.full) }, config: { hours: 24, label: 'Buenos Aires' }, size: { w: 480, h: 160 }, ctx: ctxAt({ locale: 'en-US' }) }],
    });
    expect(report.problems).toEqual([]);
  }, 60_000);
});
