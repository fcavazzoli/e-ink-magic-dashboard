import { beforeAll, describe, expect, it } from 'vitest';
import { timeClock } from '@magicdashboard/capabilities';
import {
  createWidgetKit,
  ctxAt,
  examplesOf,
  okSlot,
  testGoldens,
  testWidget,
  unsyncedCtx,
  type WidgetKit,
} from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import clockWidget from './index.js';

// Card 2.19 [PROPOSED]: `clock` shows the time of its slot data (not the time of the render),
// with the weekday and the date in the locale and the time zone of the device.

const widget: AnyWidget = clockWidget;
const examples = examplesOf(timeClock);
const size = widget.size.default;

let kit: WidgetKit;
beforeAll(async () => {
  kit = await createWidgetKit();
});

describe('clock content', () => {
  it('shows the time, the weekday and the date of the data in the locale and the time zone', async () => {
    const gb = await kit.render(widget, { data: { main: okSlot(examples.full) }, size, ctx: ctxAt({ locale: 'en-GB', timeZone: 'UTC' }) });
    expect(gb.texts).toEqual(expect.arrayContaining(['23:55', 'Wednesday', '9 Dec 2026']));
    // The same instant is 20:55 on Wednesday in Buenos Aires, and the weekday is in Spanish.
    const ar = await kit.render(widget, { data: { main: okSlot(examples.full) }, size, ctx: ctxAt({ locale: 'es-ES', timeZone: 'America/Argentina/Buenos_Aires' }) });
    expect(ar.texts).toEqual(expect.arrayContaining(['20:55', 'miércoles']));
    // en-US writes the 12-hour form.
    const us = await kit.render(widget, { data: { main: okSlot(examples.full) }, size, ctx: ctxAt({ locale: 'en-US', timeZone: 'UTC' }) });
    expect(us.texts.join('|')).toMatch(/11:55\sPM/);
  });

  it('shows the time of the data, not the time of the render', async () => {
    const ctx = ctxAt({ locale: 'en-GB', now: '2026-12-09T23:58:00.000Z' });
    const result = await kit.render(widget, { data: { main: okSlot(examples.full) }, size, ctx });
    expect(result.texts).toContain('23:55');
    expect(result.texts).not.toContain('23:58');
  });

  it('gives the same frame for two renders in one step and a different frame in the next step', async () => {
    const at = (time: string, now: string) =>
      kit.render(widget, { data: { main: okSlot({ time }, now) }, size, ctx: ctxAt({ locale: 'en-GB', now }) });
    const first = await at('2026-12-09T12:05:00.000Z', '2026-12-09T12:05:00.000Z');
    const later = await at('2026-12-09T12:05:00.000Z', '2026-12-09T12:08:00.000Z');
    const next = await at('2026-12-09T12:10:00.000Z', '2026-12-09T12:10:00.000Z');
    expect(later.tile.rgba).toEqual(first.tile.rgba);
    expect(next.tile.rgba).not.toEqual(first.tile.rgba);
  });

  it('hides the weekday and the date when showDate is false', async () => {
    const result = await kit.render(widget, { data: { main: okSlot(examples.full) }, size, config: { showDate: false }, ctx: ctxAt({ locale: 'en-GB' }) });
    expect(result.texts).toContain('23:55');
    expect(result.texts).not.toContain('Wednesday');
  });

  it('shows no time and no date with an unsynced clock of the device: a saved value can be from before the boot', async () => {
    const result = await kit.render(widget, { data: { main: okSlot(examples.full) }, size, ctx: unsyncedCtx({ locale: 'en-GB' }) });
    expect(result.texts).toContain('--:--');
    expect(result.texts).not.toContain('23:55');
    expect(result.texts).not.toContain('Wednesday');
  });
});

describe('clock with the widget kit', () => {
  it('draws each example, size and state without a failure, a missing glyph or a color outside the theme; the migrations pass', async () => {
    const report = await testWidget(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);

  it('matches its golden images (full, minimal, loading, stale, error, unbound)', async () => {
    const report = await testGoldens(widget, {
      extraCases: [
        { name: 'digital', data: { main: okSlot(examples.full) }, config: { style: 'digital' }, size, ctx: ctxAt({ locale: 'en-US' }) },
        { name: 'analog', data: { main: okSlot(examples.full) }, config: { style: 'analog' }, size, ctx: ctxAt({ locale: 'en-US' }) },
        { name: 'calendar-rounded', data: { main: okSlot(examples.full) }, config: { style: 'calendar', frame: 'rounded' }, size: { w: 160, h: 240 }, ctx: ctxAt({ locale: 'en-US' }) },
        { name: 'minimal-inverted', data: { main: okSlot(examples.full) }, config: { style: 'minimal', hourCycle: '24h', frame: 'inverted' }, size, ctx: ctxAt({ locale: 'en-US' }) },
      ],
    });
    expect(report.problems).toEqual([]);
  }, 60_000);
});

describe('clock styles and frames (ADR-0024)', () => {
  const frames = ['rule', 'outline', 'rounded', 'inverted', 'none'] as const;
  const styles = ['classic', 'digital', 'analog', 'calendar', 'minimal'] as const;

  it.each(styles.flatMap((style) => frames.map((frame) => ({ style, frame }))))(
    '$style in the $frame frame draws each example, size and state without a failure, a missing glyph or a color outside the theme',
    async (config) => {
      const report = await testWidget(widget, { config });
      expect(report.problems).toEqual([]);
    },
  );

  it('writes the time in the hour cycle of the config, not of the locale', async () => {
    const kit = await createWidgetKit();
    const data = { main: okSlot(examples.full) };
    const h23 = await kit.render(widget, { data, size, config: { hourCycle: '24h' }, ctx: ctxAt({ locale: 'en-US' }) });
    expect(h23.texts).toContain('23:55');
    const h12 = await kit.render(widget, { data, size, config: { hourCycle: '12h' }, ctx: ctxAt({ locale: 'en-GB' }) });
    expect(h12.texts.join(' ')).toMatch(/11:55/);
  });

  it('digital: draws the digits as shapes (no text of the time) and the day period of a 12-hour time', async () => {
    const kit = await createWidgetKit();
    const { texts, tree } = await kit.render(widget, { data: { main: okSlot(examples.full) }, size, config: { style: 'digital' }, ctx: ctxAt({ locale: 'en-US' }) });
    expect(texts.join(' ')).not.toMatch(/\d\d:\d\d/);
    expect(texts).toContain('PM');
    expect(JSON.stringify(tree)).toContain('"type":"path"');
  });

  it('analog: shows the day of the month and the month next to the face', async () => {
    const kit = await createWidgetKit();
    const { texts } = await kit.render(widget, { data: { main: okSlot(examples.full) }, size, config: { style: 'analog' }, ctx: ctxAt({ locale: 'en-US' }) });
    expect(texts).toEqual(expect.arrayContaining(['Wednesday', '9', 'December']));
  });

  it('analog: in a narrow tile writes the short month and weekday, so the names are not cut', async () => {
    const kit = await createWidgetKit();
    const { texts } = await kit.render(widget, { data: { main: okSlot(examples.full) }, size: { w: 320, h: 240 }, config: { style: 'analog' }, ctx: ctxAt({ locale: 'en-US' }) });
    expect(texts).toEqual(expect.arrayContaining(['Wed', '9', 'Dec']));
  });

  it.each(styles)('%s: with an unsynced clock shows no time and no date', async (style) => {
    const kit = await createWidgetKit();
    const { texts } = await kit.render(widget, { data: { main: okSlot(examples.full) }, size, config: { style }, ctx: unsyncedCtx({ locale: 'en-US' }) });
    expect(texts.join(' ')).not.toMatch(/23:55|11:55|Wednesday|December/);
  });
});
