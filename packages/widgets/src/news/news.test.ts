import { describe, expect, it } from 'vitest';
import { newsHeadlines } from '@magicdashboard/capabilities';
import { createWidgetKit, ctxAt, okSlot, staleSlot, testGoldens, testWidget } from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import newsWidget, { printable } from './index.js';

// The `news` widget [PROPOSED, ADR-0028]. The kit draws each example, size and state with one
// source; the tests below check what a person sees with real headlines: several sources, long
// titles, characters that the fonts do not have, and small tiles.

const widget: AnyWidget = newsWidget;
const { full } = newsHeadlines.examples;
const item = (title: string, source: string, publishedAt = '2026-12-04T11:00:00Z') => ({ title, source, publishedAt });

describe('news content', () => {
  it('shows a section for the feed: its name, its top 3 headlines with their outlet and time, and the name of the widget in the language of the locale', async () => {
    const kit = await createWidgetKit();
    const shown = await kit.render(widget, { data: { feeds: [okSlot(full)] }, size: { w: 800, h: 480 } });
    expect(shown.texts).toEqual(expect.arrayContaining(['News', 'Google News · Argentina', 'Central bank holds rates steady as inflation cools for a third month', 'Reuters · 11:40 AM']));
    // The default is the top 3: the fourth headline is not shown.
    expect(shown.texts.join(' ')).not.toContain('coral reef');
    expect(shown.textLayout).toEqual([]);
    const es = await kit.render(widget, { data: { feeds: [okSlot(full)] }, size: { w: 800, h: 480 }, ctx: ctxAt({ locale: 'es-AR' }) });
    expect(es.texts).toContain('Noticias');
  });

  it('shows one section for each feed, each with its own top headlines in the order of the feed', async () => {
    const kit = await createWidgetKit();
    const google = { feed: 'Google News · Argentina', items: [item('A first', 'Clarín'), item('A second', 'Infobae'), item('A third', 'Perfil')] };
    const bbc = { items: [item('B first', 'BBC News'), item('B second', 'BBC News')] };
    const two = await kit.render(widget, { data: { feeds: [okSlot(google), okSlot(bbc)] }, config: { layout: 'titles', count: '2' }, size: { w: 800, h: 480 } });
    expect(two.texts.filter((text) => text !== 'News')).toEqual(['Google News · Argentina', 'A first', 'A second', 'BBC News', 'B first', 'B second']);
    const one = await kit.render(widget, { data: { feeds: [okSlot(google), okSlot(bbc)] }, config: { layout: 'titles', count: '1' }, size: { w: 800, h: 480 } });
    expect(one.texts.filter((text) => text !== 'News')).toEqual(['Google News · Argentina', 'A first', 'BBC News', 'B first']);
  });

  it('names a feed of one outlet by the outlet and shows only the time under each headline, with the weekday for an earlier day', async () => {
    const kit = await createWidgetKit();
    const old = { items: [item('Yesterday news', 'AP News', '2026-12-03T22:10:00Z')] };
    const shown = await kit.render(widget, { data: { feeds: [okSlot(old)] }, size: widget.size.default });
    expect(shown.texts).toEqual(['News', 'AP News', 'Yesterday news', 'Thu 10:10 PM']);
    const off = await kit.render(widget, { data: { feeds: [okSlot(old)] }, config: { showTime: false }, size: widget.size.default });
    expect(off.texts).toEqual(['News', 'AP News', 'Yesterday news']);
  });

  it('shows fewer headlines, then "+N more", when the feeds do not fit, and never cuts a text, in each layout and size', async () => {
    const kit = await createWidgetKit();
    const long = 'Una crónica muy larga '.repeat(12).trim();
    const feeds = [okSlot({ items: [item(long, 'La Nación'), ...full.items] }), ...[1, 2, 3, 4, 5].map(() => okSlot(full))];
    for (const layout of ['list', 'titles']) {
      for (const size of [widget.size.min, { w: 240, h: 160 }, widget.size.default, { w: 800, h: 160 }, widget.size.max]) {
        const shown = await kit.render(widget, { data: { feeds }, config: { layout, count: '5' }, size });
        expect(shown.textLayout, `${layout} ${size.w}×${size.h}`).toEqual([]);
        expect(shown.missingGlyphs, `${layout} ${size.w}×${size.h}`).toEqual([]);
        // The whole headline, or its first whole words and "…".
        const first = shown.texts.find((text) => text.startsWith('Una crónica'));
        expect(first === long || /(larga|muy|crónica|Una)…$/.test(first ?? ''), `${layout} ${size.w}×${size.h}: ${first}`).toBe(true);
      }
    }
    const small = await kit.render(widget, { data: { feeds }, config: { count: '5' }, size: { w: 240, h: 160 } });
    expect(small.texts.some((text) => /^\+\d+ more$/.test(text))).toBe(true);
  });

  it('never cuts a headline of capital and wide letters, the widest text for its length', async () => {
    const kit = await createWidgetKit();
    const wide = [
      item('WWW MMM WAM: MEMORÁNDUM WOMEN MAXIMUM MOMENTUM WARM WINDOWS WORLDWIDE MOMENT', 'BBC News'),
      item('ÚLTIMO MOMENTO: EL GOBIERNO ANUNCIÓ MEDIDAS DE EMERGENCIA EN TODO EL PAÍS', 'Clarín'),
      item('Mmmm www mmm www mmm www mmm www mmm www mmm www mmm www mmm www', 'Reuters'),
    ];
    for (const layout of ['list', 'titles']) {
      for (const size of [widget.size.min, { w: 240, h: 160 }, widget.size.default, { w: 400, h: 480 }, { w: 800, h: 160 }, widget.size.max]) {
        const shown = await kit.render(widget, { data: { feeds: [okSlot({ items: wide })] }, config: { layout }, size });
        expect(shown.textLayout, `${layout} ${size.w}×${size.h}`).toEqual([]);
      }
    }
  });

  it('replaces the characters that the fonts do not have: curly quotes and dashes by straight ones, emoji by nothing', () => {
    expect(printable('“Hola” — it’s 🔥 news now')).toBe('"Hola" - it\'s news now'.replace(' ', ' '));
  });

  it('shows a section that says that a feed is loading or in error next to the feeds with headlines, and the stale badge', async () => {
    const kit = await createWidgetKit();
    const mixed = await kit.render(widget, {
      data: { feeds: [okSlot(full), { status: 'loading' as const }, { status: 'error' as const, error: { code: 'upstream' as const, message: 'down' } }] },
      size: widget.size.max,
    });
    expect(mixed.texts).toEqual(expect.arrayContaining(['Google News · Argentina', 'Loading…', 'No data: error']));
    const stale = await kit.render(widget, { data: { feeds: [staleSlot(full, '2026-12-04T10:00:00.000Z')] }, size: widget.size.default });
    expect(stale.texts.some((text) => text.startsWith('Stale'))).toBe(true);
    expect(stale.textLayout).toEqual([]);
  });
});

describe('news with the widget kit', () => {
  it('draws each example, size and state without a failure, a missing glyph or a color outside the theme; the migrations pass', async () => {
    const report = await testWidget(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);

  it('matches its golden images (full, minimal, loading, stale, error, unbound)', async () => {
    const report = await testGoldens(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);
});
