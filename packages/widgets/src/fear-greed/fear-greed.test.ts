import { describe, expect, it } from 'vitest';
import { marketSentiment } from '@magicdashboard/capabilities';
import { createWidgetKit, ctxAt, okSlot, staleSlot, testGoldens, testWidget } from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import fearGreedWidget from './index.js';

// The `fear-greed` widget [PROPOSED, ADR-0025]. The kit draws each example, size and state; the
// tests below check what a person sees on the tile.

const widget: AnyWidget = fearGreedWidget;
const { full } = marketSentiment.examples;

describe('fear-greed content', () => {
  it('shows the value, the name of its band and the source of the data', async () => {
    const kit = await createWidgetKit();
    const { texts } = await kit.render(widget, { data: { index: okSlot(full) }, size: widget.size.default });
    expect(texts).toEqual(expect.arrayContaining(['Fear & Greed', '28', 'Fear', 'Source: alternative.me']));
  });

  it('writes the band and the source in Spanish for an es locale', async () => {
    const kit = await createWidgetKit();
    const at = async (value: number, band: string) =>
      (await kit.render(widget, { data: { index: okSlot({ ...full, value, band }) }, size: widget.size.default, ctx: ctxAt({ locale: 'es-AR' }) })).texts;
    expect(await at(7, 'extreme-fear')).toEqual(expect.arrayContaining(['Miedo y codicia', 'Miedo extremo', 'Fuente: alternative.me']));
    expect(await at(50, 'neutral')).toContain('Neutral');
    expect(await at(64, 'greed')).toContain('Codicia');
    expect(await at(90, 'extreme-greed')).toContain('Codicia extrema');
  });

  it('shows the source in each layout, at the smallest and the largest size, and with the stale badge', async () => {
    const kit = await createWidgetKit();
    for (const layout of ['gauge', 'bar'])
      for (const size of [widget.size.min, widget.size.max]) {
        const shown = await kit.render(widget, { data: { index: staleSlot(full, '2026-12-04T10:00:00.000Z') }, config: { layout }, size });
        expect(shown.texts).toContain('Source: alternative.me');
        expect(shown.texts.some((text) => text.startsWith('Stale'))).toBe(true);
        expect(shown.textLayout).toEqual([]);
      }
  });

  it('a long label goes to two lines in a narrow tile, with no text cut', async () => {
    const kit = await createWidgetKit();
    const shown = await kit.render(widget, { data: { index: okSlot(full) }, config: { label: 'Crypto fear and greed index today' }, size: { w: 160, h: 160 } });
    expect(shown.texts).toContain('Crypto fear and greed index today');
    expect(shown.textLayout).toEqual([]);
  });
});

describe('fear-greed with the widget kit', () => {
  it('draws each example, size and state without a failure, a missing glyph or a color outside the theme; the migrations pass', async () => {
    const report = await testWidget(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);

  it('matches its golden images (full, minimal, loading, stale, error, unbound)', async () => {
    const report = await testGoldens(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);
});
