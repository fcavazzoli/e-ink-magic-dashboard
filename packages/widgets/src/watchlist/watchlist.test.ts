import { describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { createWidgetKit, ctxAt, okSlot, staleSlot, testGoldens, testWidget } from '@magicdashboard/plugin-testing';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import watchlistWidget from './index.js';

// The `watchlist` widget [PROPOSED, ADR-0025]. The kit draws each example, size and state with a
// list of one quote; the tests below check what a person sees with several quotes.

const widget: AnyWidget = watchlistWidget;
const { full } = marketQuote.examples;
const eth = { ...full, symbol: 'ETH', price: 3456.78, change: { '24h': 2.1 } };
const sol = { ...full, symbol: 'SOL', price: 187.3, change: {}, history: undefined };

describe('watchlist content', () => {
  it('shows one row for each quote, in the order of the bindings: the symbol, the price and the change of the window', async () => {
    const kit = await createWidgetKit();
    const { texts } = await kit.render(widget, { data: { quotes: [okSlot(full), okSlot(eth), okSlot(sol)] }, size: widget.size.default });
    expect(texts.filter((text) => ['BTC', 'ETH', 'SOL'].includes(text))).toEqual(['BTC', 'ETH', 'SOL']);
    expect(texts).toEqual(expect.arrayContaining(['$97,250.50', '▼ -1.85%', '$3,456.78', '▲ +2.1%', '$187.30']));
  });

  it('shows the change of the window of the config, and the window in the header', async () => {
    const kit = await createWidgetKit();
    const { texts } = await kit.render(widget, { data: { quotes: [okSlot(full)] }, config: { changeWindow: '7d' }, size: widget.size.default });
    expect(texts).toEqual(expect.arrayContaining(['7d', '▲ +6.3%']));
    expect(texts).not.toContain('▼ -1.85%');
  });

  it('shows the label of the config, or the name of the widget in the language of the locale', async () => {
    const kit = await createWidgetKit();
    const quotes = [okSlot(full)];
    expect((await kit.render(widget, { data: { quotes }, config: { label: 'Crypto' }, size: widget.size.default })).texts).toContain('Crypto');
    expect((await kit.render(widget, { data: { quotes }, size: widget.size.default })).texts).toContain('Watchlist');
    expect((await kit.render(widget, { data: { quotes }, size: widget.size.default, ctx: ctxAt({ locale: 'es-AR' }) })).texts).toContain('Lista de seguimiento');
  });

  it('says which rows are loading, in error or without a provider, and keeps the rows that have data', async () => {
    const kit = await createWidgetKit();
    const quotes = [okSlot(full), { status: 'loading' as const }, { status: 'error' as const, error: { code: 'upstream' as const, message: 'down' } }, { status: 'unbound' as const }];
    const { texts } = await kit.render(widget, { data: { quotes }, size: { w: 400, h: 240 } });
    expect(texts).toEqual(expect.arrayContaining(['BTC', 'Loading…', 'No data: error', 'No provider']));
    expect(texts.join(' ')).not.toContain('down');
  });

  it('shows the stale badge when one quote is stale', async () => {
    const kit = await createWidgetKit();
    const { texts } = await kit.render(widget, { data: { quotes: [okSlot(full), staleSlot(eth, '2026-12-04T10:00:00.000Z')] }, size: { w: 400, h: 240 } });
    expect(texts.some((text) => text.startsWith('Stale'))).toBe(true);
  });

  it('in a low tile shows the rows that fit and "+N more" for the others, with no text cut', async () => {
    const kit = await createWidgetKit();
    const quotes = Array.from({ length: 8 }, (_, index) => okSlot({ ...full, symbol: `C${index}` }));
    const shown = await kit.render(widget, { data: { quotes }, size: { w: 240, h: 100 } });
    const rows = shown.texts.filter((text) => /^C\d$/.test(text));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(8);
    expect(shown.texts).toContain(`+${8 - rows.length} more`);
    expect(shown.textLayout).toEqual([]);
  });

  it('in a narrow tile leaves out the chart but keeps the price and the change of a large price, with no text cut', async () => {
    const kit = await createWidgetKit();
    const quotes = [okSlot({ ...full, currency: 'ARS', price: 123_456_789.12 }), okSlot(eth)];
    const shown = await kit.render(widget, { data: { quotes }, size: { w: 280, h: 120 }, ctx: ctxAt({ locale: 'es-AR' }) });
    // `Intl` puts a no-break space after the currency sign.
    expect(shown.texts.map((text) => text.replace(/\s/g, ' '))).toEqual(expect.arrayContaining(['$ 123.456.789,12', '▼ -1,85%']));
    expect(shown.textLayout).toEqual([]);
  });
});

describe('watchlist with the widget kit', () => {
  it('draws each example, size and state without a failure, a missing glyph or a color outside the theme; the migrations pass', async () => {
    const report = await testWidget(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);

  it('matches its golden images (full, minimal, loading, stale, error, unbound)', async () => {
    const report = await testGoldens(widget);
    expect(report.problems).toEqual([]);
  }, 60_000);
});
