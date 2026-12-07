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
    const report = await testGoldens(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);
});
