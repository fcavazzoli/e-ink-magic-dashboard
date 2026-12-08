import { beforeAll, describe, expect, it } from 'vitest';
import { createWidgetKit, ctxAt, okSlot, testGoldens, testWidget, unsyncedCtx, type WidgetKit } from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import calendarWidget from './index.js';

// `calendar` [PROPOSED, ADR-0027]: the dates around today. Today is the local date of the time of
// the slot in the time zone of the device, not the date of the render.

const widget: AnyWidget = calendarWidget;
// A Wednesday at 23:55 UTC: Thursday 10 December in Tokyo.
const wednesday = { main: okSlot({ time: '2026-12-09T23:55:00.000Z' }) };
const size = widget.size.default;

let kit: WidgetKit;
beforeAll(async () => {
  kit = await createWidgetKit();
});

describe('calendar content', () => {
  it('month: shows the month, the names of the weekdays and each day of the month', async () => {
    const { texts } = await kit.render(widget, { data: wednesday, size, ctx: ctxAt({ locale: 'en-US', timeZone: 'UTC' }) });
    expect(texts).toEqual(expect.arrayContaining(['December 2026', 'Mon', 'Sun', '1', '9', '31']));
    // December 2026 starts on a Tuesday: no day of November or January is in the grid.
    expect(texts.filter((text) => text === '30')).toHaveLength(1);
  });

  it('today is the local date of the data in the time zone of the device', async () => {
    const tokyo = await kit.render(widget, { data: wednesday, size, config: { view: 'day' }, ctx: ctxAt({ locale: 'en-US', timeZone: 'Asia/Tokyo' }) });
    expect(tokyo.texts).toEqual(expect.arrayContaining(['Thursday', '10']));
    const utc = await kit.render(widget, { data: wednesday, size, config: { view: 'day' }, ctx: ctxAt({ locale: 'en-US', timeZone: 'UTC' }) });
    expect(utc.texts).toEqual(expect.arrayContaining(['Wednesday', '9']));
  });

  it('week: shows the 7 days of the week of today, across the end of the month, from the first day of the config', async () => {
    const data = { main: okSlot({ time: '2026-12-30T12:00:00.000Z' }) };
    const monday = await kit.render(widget, { data, size, config: { view: 'week' }, ctx: ctxAt({ locale: 'en-US', timeZone: 'UTC' }) });
    expect(monday.texts.filter((text) => /^\d+$/.test(text))).toEqual(['28', '29', '30', '31', '1', '2', '3']);
    const sunday = await kit.render(widget, { data, size, config: { view: 'week', weekStart: 'sunday' }, ctx: ctxAt({ locale: 'en-US', timeZone: 'UTC' }) });
    expect(sunday.texts.filter((text) => /^\d+$/.test(text))).toEqual(['27', '28', '29', '30', '31', '1', '2']);
  });

  it('month: a leap February has 29 days and a February of a common year has 28', async () => {
    const at = async (time: string) => (await kit.render(widget, { data: { main: okSlot({ time }) }, size, ctx: ctxAt({ locale: 'en-US', timeZone: 'UTC' }) })).texts;
    expect(await at('2028-02-10T12:00:00.000Z')).toContain('29');
    expect(await at('2027-02-10T12:00:00.000Z')).not.toContain('29');
  });

  it('writes the names in the language of the device', async () => {
    const { texts } = await kit.render(widget, { data: wednesday, size, ctx: ctxAt({ locale: 'es-AR', timeZone: 'UTC' }) });
    expect(texts).toEqual(expect.arrayContaining(['diciembre de 2026', 'lun', 'dom']));
  });

  it('gives the same frame for each time of one day, so the panel refreshes one time in each day', async () => {
    const at = (time: string) => kit.render(widget, { data: { main: okSlot({ time }, time) }, size, ctx: ctxAt({ locale: 'en-US', timeZone: 'UTC', now: time }) });
    const morning = await at('2026-12-09T08:00:00.000Z');
    const evening = await at('2026-12-09T20:00:00.000Z');
    const tomorrow = await at('2026-12-10T08:00:00.000Z');
    expect(evening.tile.rgba).toEqual(morning.tile.rgba);
    expect(tomorrow.tile.rgba).not.toEqual(morning.tile.rgba);
  });

  it('falls back to the week and then to the day when the month does not fit the tile', async () => {
    const low = await kit.render(widget, { data: wednesday, size: { w: 320, h: 100 }, ctx: ctxAt({ locale: 'en-US', timeZone: 'UTC' }) });
    expect(low.texts).toContain('7');
    expect(low.texts).not.toContain('31');
    const tiny = await kit.render(widget, { data: wednesday, size: widget.size.min, ctx: ctxAt({ locale: 'en-US', timeZone: 'UTC' }) });
    expect(tiny.texts).toContain('9');
    expect(tiny.texts).not.toContain('10');
  });

  it('icon: shows the short month in capitals over the day, also in the smallest tile', async () => {
    const { texts } = await kit.render(widget, { data: wednesday, size: widget.size.min, config: { view: 'icon' }, ctx: ctxAt({ locale: 'en-US', timeZone: 'UTC' }) });
    expect(texts).toEqual(['DEC', '9']);
    const es = await kit.render(widget, { data: wednesday, size: { w: 120, h: 120 }, config: { view: 'icon' }, ctx: ctxAt({ locale: 'es-AR', timeZone: 'UTC' }) });
    expect(es.texts).toEqual(['DIC', '9']);
  });

  it.each(['month', 'week', 'day', 'icon'] as const)('%s: with an unsynced clock shows no date', async (view) => {
    const { texts } = await kit.render(widget, { data: wednesday, size, config: { view }, ctx: unsyncedCtx({ locale: 'en-US' }) });
    expect(texts).toContain('--');
    expect(texts.join(' ')).not.toMatch(/December|Wednesday|\b9\b/);
  });
});

describe('calendar with the widget kit', () => {
  it.each(['month', 'week', 'day', 'icon'].flatMap((view) => ['rule', 'outline', 'inverted'].map((frame) => ({ view, frame }))))(
    '$view in the $frame frame draws each example, size and state without a failure, a missing glyph, a cut text or a color outside the theme',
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
      extraCases: [
        { name: 'week', data: wednesday, config: { view: 'week' }, size: { w: 400, h: 120 }, ctx: ctxAt({ locale: 'en-US' }) },
        { name: 'icon', data: wednesday, config: { view: 'icon' }, size: { w: 80, h: 80 }, ctx: ctxAt({ locale: 'en-US' }) },
        { name: 'day-inverted', data: wednesday, config: { view: 'day', frame: 'inverted' }, size: { w: 160, h: 160 }, ctx: ctxAt({ locale: 'en-US' }) },
      ],
    });
    expect(report.problems).toEqual([]);
  }, 60_000);
});
