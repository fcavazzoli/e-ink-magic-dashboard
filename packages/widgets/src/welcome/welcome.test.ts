import { beforeAll, describe, expect, it } from 'vitest';
import { deviceInfo } from '@magicdashboard/capabilities';
import { createWidgetKit, ctxAt, examplesOf, okSlot, sizesOf, staleSlot, unsyncedCtx, testGoldens, testWidget, type WidgetKit } from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import welcomeWidget from './index.js';

// Card 1.26: with the `full` and `minimal` examples of `device.info`, at the minimum, default and
// maximum sizes and in both languages, `welcome` draws (a real render with Satori and resvg)
// without missing glyphs and only with theme colors.

const widget: AnyWidget = welcomeWidget;
const examples = examplesOf(deviceInfo);
const full = deviceInfo.data.parse(deviceInfo.examples.full);
const locales = ['en-US', 'es-AR'];

let kit: WidgetKit;
beforeAll(async () => {
  kit = await createWidgetKit();
});

describe('welcome with the device.info examples', () => {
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

describe('welcome content', () => {
  const size = widget.size.default;

  it('shows the address of the editor as text, with the host name and the first IP address', async () => {
    const { texts } = await kit.render(widget, { data: { device: okSlot(examples.full) }, size });
    expect(texts).toContain('http://magicdashboard.local:8080/');
    expect(texts).toContain('magicdashboard · 192.0.2.24');
    expect(texts).not.toContain('No network connection');
    expect(texts).not.toContain('Time not synced');
  });

  it('shows the network and the clock problems of the data, also with a synced clock in ctx', async () => {
    const { texts } = await kit.render(widget, { data: { device: okSlot({ ...full, network: { online: false }, clock: { synced: false } }) }, size });
    expect(texts).toContain('No network connection');
    expect(texts).toContain('Time not synced');
  });

  it('with an unsynced clock shows "Hora no sincronizada" in Spanish, without missing glyphs', async () => {
    const result = await kit.render(widget, { data: { device: okSlot(examples.minimal) }, size: widget.size.min, ctx: unsyncedCtx({ locale: 'es-AR' }) });
    expect(result.texts).toContain('Hora no sincronizada');
    expect(result.texts).toContain('Sin conexión de red');
    expect(result.texts).toContain('pi');
    expect(result.missingGlyphs).toEqual([]);
    expect(result.offThemeColors).toEqual([]);
  });

  it('draws a long address at the minimum size without missing glyphs', async () => {
    const long = { ...full, adminUrl: 'http://a-very-long-host-name-for-this-raspberry-pi-device.local:8080/' };
    const result = await kit.render(widget, { data: { device: okSlot(long) }, size: widget.size.min });
    expect(result.texts).toContain(long.adminUrl);
    expect(result.missingGlyphs).toEqual([]);
  });

  it('draws stale data with the stale badge', async () => {
    const { texts } = await kit.render(widget, { data: { device: staleSlot(examples.full, '2026-12-04T09:30:00Z') }, size, ctx: ctxAt({ locale: 'en-US' }) });
    expect(texts.join(' ')).toMatch(/Stale · 09:30/);
  });
});

describe('welcome with the widget kit (card 1.35)', () => {
  it('draws each example, size and state without a failure, a missing glyph or a color outside the theme; the migrations pass', async () => {
    const report = await testWidget(widget, { kit });
    expect(report.problems).toEqual([]);
  });

  it('matches its golden images (full, minimal, loading, stale, error, unbound, first-boot)', async () => {
    const report = await testGoldens(widget, {
      kit,
      // The first boot of the server test of card 1.27 (apps/server/src/server.test.ts): its frame
      // must match this file. The data and the context of that test, written out in full.
      extraCases: [
        {
          name: 'first-boot',
          data: {
            device: okSlot({
              hostname: 'magicdashboard',
              ips: [],
              adminUrl: 'http://localhost:0/',
              version: '1.0.0',
              network: { online: true },
              clock: { synced: true },
            }),
          },
          size: { w: 800, h: 480 },
          ctx: ctxAt({ locale: 'es-AR', timeZone: 'America/Buenos_Aires', now: '2026-12-05T10:00:00.000Z' }),
        },
      ],
    });
    expect(report.problems).toEqual([]);
  });
});
