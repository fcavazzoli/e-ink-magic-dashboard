import { beforeAll, describe, expect, it } from 'vitest';
import { deviceInfo } from '@magicdashboard/capabilities';
import { createWidgetKit, ctxAt, examplesOf, okSlot, sizesOf, staleSlot, unsyncedCtx, testGoldens, testWidget, type WidgetKit } from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import deviceStatusWidget from './index.js';

// Card 1.26: with the `full` and `minimal` examples of `device.info`, at the minimum, default and
// maximum sizes and in both languages, `device-status` draws (a real render with Satori and
// resvg) without missing glyphs and only with theme colors.

const widget: AnyWidget = deviceStatusWidget;
const examples = examplesOf(deviceInfo);
const full = deviceInfo.data.parse(deviceInfo.examples.full);
const locales = ['en-US', 'es-AR'];

let kit: WidgetKit;
beforeAll(async () => {
  kit = await createWidgetKit();
});

describe('device-status with the device.info examples', () => {
  const cases = (['full', 'minimal'] as const).flatMap((example) =>
    sizesOf(widget).flatMap(([sizeName, size]) => locales.map((locale) => ({ example, sizeName, size, locale }))),
  );

  it.each(cases)('$example at the $sizeName size in $locale: a real tile without missing glyphs or colors outside the theme', async ({ example, size, locale }) => {
    const result = await kit.render(widget, { data: { device: okSlot(examples[example]) }, size, ctx: ctxAt({ locale }) });
    expect(result.tile.w).toBe(size.w);
    expect(result.tile.h).toBe(size.h);
    expect(result.missingGlyphs).toEqual([]);
    expect(result.offThemeColors).toEqual([]);
  });
});

describe('device-status content', () => {
  const size = widget.size.default;

  it('shows the host name, the address of the editor, the IP addresses and the version', async () => {
    const { texts } = await kit.render(widget, { data: { device: okSlot(examples.full) }, size });
    expect(texts).toContain('magicdashboard');
    expect(texts).toContain('http://magicdashboard.local:8080/');
    expect(texts).toContain('192.0.2.24, 198.51.100.7, 2001:db8::24');
    expect(texts).toContain('1.0.0');
    expect(texts).toContain('Online');
    expect(texts).toContain('Synced');
  });

  it('shows "Offline" and "Time not synced" from the data, also with a synced clock in ctx', async () => {
    const { texts } = await kit.render(widget, { data: { device: okSlot({ ...full, network: { online: false }, clock: { synced: false } }) }, size });
    expect(texts).toContain('Offline');
    expect(texts).toContain('Time not synced');
  });

  it('with an unsynced clock shows "Hora no sincronizada" in Spanish, without missing glyphs', async () => {
    const result = await kit.render(widget, {
      data: { device: okSlot({ ...full, clock: { synced: false } }) },
      size: widget.size.min,
      ctx: unsyncedCtx({ locale: 'es-AR' }),
    });
    expect(result.texts).toContain('Hora no sincronizada');
    expect(result.missingGlyphs).toEqual([]);
    expect(result.offThemeColors).toEqual([]);
  });

  it('with no IP address says so', async () => {
    const { texts } = await kit.render(widget, { data: { device: okSlot(examples.minimal) }, size, ctx: ctxAt({ locale: 'es-AR' }) });
    expect(texts).toContain('Sin dirección IP');
    expect(texts).toContain('Sin conexión');
  });

  it('shows at most three IP addresses and the number of the others', async () => {
    const ips = ['192.0.2.1', '192.0.2.2', '192.0.2.3', '192.0.2.4', '192.0.2.5'];
    const { texts } = await kit.render(widget, { data: { device: okSlot({ ...full, ips }) }, size });
    expect(texts).toContain('192.0.2.1, 192.0.2.2, 192.0.2.3 +2');
  });

  it('draws a long host name and a long address at the minimum size without missing glyphs', async () => {
    const long = { ...full, hostname: 'a-very-long-host-name-for-this-raspberry-pi-device', adminUrl: 'http://a-very-long-host-name-for-this-raspberry-pi-device.local:8080/' };
    const result = await kit.render(widget, { data: { device: okSlot(long) }, size: widget.size.min });
    expect(result.tile.w).toBe(widget.size.min.w);
    expect(result.missingGlyphs).toEqual([]);
  });

  it('draws stale data with the stale badge', async () => {
    const { texts } = await kit.render(widget, { data: { device: staleSlot(examples.full, '2026-12-04T09:30:00Z') }, size, ctx: ctxAt({ locale: 'en-US' }) });
    expect(texts.join(' ')).toMatch(/Stale · 09:30/);
  });
});

describe('device-status with the widget kit (card 1.35)', () => {
  it('draws each example, size and state without a failure, a missing glyph or a color outside the theme; the migrations pass', async () => {
    const report = await testWidget(widget, { kit });
    expect(report.problems).toEqual([]);
  });

  it('matches its golden images (full, minimal, loading, stale, error, unbound)', async () => {
    const report = await testGoldens(widget, { kit });
    expect(report.problems).toEqual([]);
  });
});
