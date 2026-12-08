import { describe, expect, it, vi } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import type { Ctx, SlotState, Theme } from '@magicdashboard/types';
import {
  defineWidget,
  NotAvailableTile,
  renderWidget,
  slot,
  StaleBadge,
  withUnsyncedIndicator,
  z,
  type Assets,
  type WidgetRegistry,
} from './index.js';

type Quote = z.output<typeof marketQuote.data>;

const theme = {
  colors: { fg: '#111111', bg: '#ffffff', muted: '#6b6b6b', positive: '#1a7f37', negative: '#cf222e', accent: '#0969da', warning: '#bf8700' },
  fonts: { body: 'inter-400', display: 'inter-700' },
} as unknown as Theme;
const assets: Assets = { resolve: () => null, local: (file) => file };
const size = { w: 320, h: 160 };
const synced: Ctx = { now: new Date('2026-01-01T12:00:00Z'), locale: 'en-US', timeZone: 'UTC' };
const unsynced: Ctx = { ...synced, now: null };
// en-GB in UTC: a 24-hour time with no AM/PM spacing that can change between ICU versions.
const gb: Ctx = { ...synced, locale: 'en-GB' };

const quote = marketQuote.examples.full as Quote;
const ok: SlotState<Quote> = { status: 'ok', value: quote, observedAt: '2026-01-01T11:58:00Z' };
const loading: SlotState<Quote> = { status: 'loading' };
const unbound: SlotState<Quote> = { status: 'unbound' };
const failed: SlotState<Quote> = { status: 'error', error: { code: 'auth', message: 'token=secret' } };

/** All the texts of a tree, in order. */
const textsOf = (node: unknown): string[] => {
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(textsOf);
  if (node !== null && typeof node === 'object' && 'props' in node) {
    return textsOf((node as { props: { children?: unknown } }).props.children);
  }
  return [];
};

/** All the style values of a tree. */
const stylesOf = (node: unknown): unknown[] => {
  if (Array.isArray(node)) return node.flatMap(stylesOf);
  if (node === null || typeof node !== 'object' || !('props' in node)) return [];
  const props = (node as { props: { style?: Record<string, unknown>; children?: unknown } }).props;
  return [...Object.values(props.style ?? {}), ...stylesOf(props.children)];
};

const priceWidget = (render: (props: { data: { quote: SlotState<Quote> } }) => unknown) =>
  defineWidget({
    id: 'price-test',
    version: 1,
    name: { es: 'Precio', en: 'Price' },
    data: { quote: slot(marketQuote) },
    config: z.object({}),
    size: { min: size, default: size, max: size },
    freshness: { maxAgeMs: 15 * 60_000 },
    render: (props) => render(props),
  });

const props = <D>(data: D, ctx: Ctx = synced) => ({ data, config: {}, size, theme, assets, ctx });

describe('renderWidget, required slot', () => {
  it.each([
    ['unbound', unbound, 'No data source'],
    ['loading', loading, 'Loading…'],
    ['error', failed, 'Authentication error'],
  ])('draws the standard tile of %s without a call to render', (_name, state, text) => {
    const render = vi.fn(() => 'widget');
    const tree = renderWidget(priceWidget(render), props({ quote: state }));
    expect(render).not.toHaveBeenCalled();
    expect(textsOf(tree)).toEqual([text]);
  });

  it('does not show the error message of the provider in the error tile', () => {
    const tree = renderWidget(priceWidget(() => null), props({ quote: failed }));
    expect(textsOf(tree).join(' ')).not.toContain('secret');
  });

  it('calls render with the state for ok and stale', () => {
    const widget = priceWidget(({ data }) => `render got ${data.quote.status}`);
    const stale: SlotState<Quote> = { ...ok, status: 'stale' };
    expect(renderWidget(widget, props({ quote: ok }))).toBe('render got ok');
    expect(renderWidget(widget, props({ quote: stale }))).toBe('render got stale');
  });

  it('when more than one required slot blocks, shows error before unbound before loading', () => {
    const widget = defineWidget({
      id: 'two',
      version: 1,
      name: { es: 'Dos', en: 'Two' },
      data: { a: slot(marketQuote), b: slot(marketQuote), c: slot(marketQuote) },
      config: z.object({}),
      size: { min: size, default: size, max: size },
      freshness: { maxAgeMs: 60_000 },
      render: () => 'widget',
    });
    expect(textsOf(renderWidget(widget, props({ a: loading, b: unbound, c: failed })))).toEqual(['Authentication error']);
    expect(textsOf(renderWidget(widget, props({ a: loading, b: unbound, c: ok })))).toEqual(['No data source']);
  });

  it.each([
    ['not_supported', 'en-US', 'Not offered by the service'],
    ['not_supported', 'es-AR', 'No disponible en el servicio'],
    ['no_recent_data', 'en-US', 'No recent data'],
    ['no_recent_data', 'es-AR', 'Sin datos recientes'],
  ] as const)('draws the fixed text of the error %s in the language of %s (card 2.8)', (code, locale, text) => {
    const state: SlotState<Quote> = { status: 'error', error: { code, message: 'from the service' } };
    expect(textsOf(renderWidget(priceWidget(() => null), props({ quote: state }, { ...synced, locale })))).toEqual([text]);
  });

  it('draws the tiles in Spanish for an es locale', () => {
    const tree = renderWidget(priceWidget(() => null), props({ quote: loading }, { ...synced, locale: 'es-AR' }));
    expect(textsOf(tree)).toEqual(['Cargando…']);
  });

  it('uses only theme colors in the standard tiles', () => {
    const colors = new Set(Object.values(theme.colors));
    for (const state of [unbound, loading, failed]) {
      const values = stylesOf(renderWidget(priceWidget(() => null), props({ quote: state }, unsynced)));
      const hexValues = values.filter((value) => typeof value === 'string' && value.startsWith('#'));
      expect(hexValues.length).toBeGreaterThan(0);
      for (const value of hexValues) expect(colors.has(value as `#${string}`)).toBe(true);
    }
  });
});

describe('renderWidget, optional and many slots', () => {
  const base = {
    version: 1,
    name: { es: 'W', en: 'W' },
    config: z.object({}),
    size: { min: size, default: size, max: size },
    freshness: { maxAgeMs: 60_000 },
  };

  it('gives an optional slot to render in any state', () => {
    const seen: string[] = [];
    const widget = defineWidget({
      ...base,
      id: 'optional',
      data: { quote: slot(marketQuote, { optional: true }) },
      render: ({ data }) => {
        seen.push(data.quote.status);
        return 'widget';
      },
    });
    for (const state of [unbound, loading, failed, ok]) renderWidget(widget, props({ quote: state }));
    expect(seen).toEqual(['unbound', 'loading', 'error', 'ok']);
  });

  it('gives a many slot to render as a list of SlotState when at least one item is ok or stale', () => {
    const widget = defineWidget({
      ...base,
      id: 'many',
      data: { quotes: slot(marketQuote, { many: true, max: 6 }) },
      render: ({ data }) => data.quotes.map((q) => q.status).join(','),
    });
    expect(renderWidget(widget, props({ quotes: [failed, ok, loading] }))).toBe('error,ok,loading');
  });

  it('draws a standard tile for a required many slot that is empty or has no ok or stale item', () => {
    const render = vi.fn(() => 'widget');
    const widget = defineWidget({ ...base, id: 'many', data: { quotes: slot(marketQuote, { many: true, max: 6 }) }, render });
    expect(textsOf(renderWidget(widget, props({ quotes: [] })))).toEqual(['No data source']);
    expect(textsOf(renderWidget(widget, props({ quotes: [loading, failed] })))).toEqual(['Authentication error']);
    expect(render).not.toHaveBeenCalled();
  });

  it('gives render an unbound state for an optional slot with no entry in data, and an empty list for an optional many slot', () => {
    const widget = defineWidget({
      ...base,
      id: 'missing',
      data: {
        quote: slot(marketQuote),
        icon: slot(marketQuote, { optional: true }),
        extra: slot(marketQuote, { many: true, max: 3, optional: true }),
      },
      render: ({ data }) => `${data.icon.status}:${data.extra.length}`,
    });
    expect(renderWidget(widget, props({ quote: ok } as never))).toBe('unbound:0');
  });

  it('gives render at most max items of a many slot, the first ones', () => {
    const widget = defineWidget({
      ...base,
      id: 'many',
      data: { quotes: slot(marketQuote, { many: true, max: 2 }) },
      render: ({ data }) => data.quotes.map((q) => q.status).join(','),
    });
    expect(renderWidget(widget, props({ quotes: [ok, failed, loading] }))).toBe('ok,error');
  });

  it('rejects a many slot that does not get a list, and a single slot that gets a list', () => {
    const many = defineWidget({ ...base, id: 'many', data: { quotes: slot(marketQuote, { many: true, max: 6 }) }, render: () => 'widget' });
    expect(() => renderWidget(many, props({ quotes: ok } as never))).toThrow(TypeError);
    const single = defineWidget({ ...base, id: 'single', data: { icon: slot(marketQuote, { optional: true }) }, render: () => 'widget' });
    expect(() => renderWidget(single, props({ icon: [ok] } as never))).toThrow(TypeError);
  });

  it('rejects a many slot without a valid max', () => {
    expect(() => slot(marketQuote, { many: true, max: 0 })).toThrow(RangeError);
  });
});

describe('renderWidget, unsynced clock', () => {
  it('with ctx.now = null adds the fixed "time not synced" indicator in a corner of the tile', () => {
    const tree = renderWidget(priceWidget(() => 'widget'), props({ quote: ok }, unsynced));
    expect(textsOf(tree)).toEqual(['widget', 'Time not synced']);
    const indicator = (tree as { props: { children: { props: { style: Record<string, unknown> } }[] } }).props.children[1];
    expect(indicator?.props.style).toMatchObject({ position: 'absolute', right: 2, bottom: 2 });
  });

  it('also adds the indicator to a standard tile', () => {
    const tree = renderWidget(priceWidget(() => 'widget'), props({ quote: loading }, unsynced));
    expect(textsOf(tree)).toEqual(['Loading…', 'Time not synced']);
  });

  it('with a synced clock returns the tree of render as it is', () => {
    const tree = renderWidget(priceWidget(() => 'widget'), props({ quote: ok }));
    expect(tree).toBe('widget');
  });
});

describe('NotAvailableTile', () => {
  it('says that the widget is not available, in the language of the locale, in a theme color', () => {
    expect(textsOf(NotAvailableTile({ size, theme, ctx: synced }))).toEqual(['Not available']);
    expect(textsOf(NotAvailableTile({ size, theme, ctx: { ...synced, locale: 'es-AR' } }))).toEqual(['No disponible']);
    expect(stylesOf(NotAvailableTile({ size, theme, ctx: synced }))).toContain(theme.colors.muted);
  });

  it('gets the unsynced indicator through withUnsyncedIndicator', () => {
    const tree = withUnsyncedIndicator(NotAvailableTile({ size, theme, ctx: unsynced }), { size, theme, ctx: unsynced });
    expect(textsOf(tree)).toEqual(['Not available', 'Time not synced']);
  });
});

describe('StaleBadge', () => {
  const stale: SlotState<Quote> = {
    status: 'stale',
    value: quote,
    observedAt: '2026-01-01T11:05:00Z',
    lastError: { code: 'timeout', message: '' },
  };

  it('shows an absolute time for a stale slot with lastError, never an age', () => {
    const at = (iso: string) => StaleBadge({ state: stale, theme, ctx: { ...gb, now: new Date(iso) } });
    // The same day, two different times of the render: the same tree.
    expect(at('2026-01-01T12:00:00Z')).toEqual(at('2026-01-01T13:30:00Z'));
    expect(textsOf(at('2026-01-01T12:00:00Z'))).toEqual(['Stale · 11:05']);
    expect(textsOf(at('2026-01-01T12:00:00Z')).join('')).not.toMatch(/ago|min/);
  });

  it('adds the date when the data is from a different day', () => {
    const badge = StaleBadge({ state: stale, theme, ctx: { ...gb, now: new Date('2026-01-03T12:00:00Z') } });
    expect(textsOf(badge)).toEqual(['Stale · 1 Jan 2026 11:05']);
  });

  it('with the width of the tile, leaves out the date, then the time, so the badge is one line', () => {
    const ctx = { ...gb, now: new Date('2026-01-03T12:00:00Z') };
    const at = (width: number) => textsOf(StaleBadge({ state: stale, theme, ctx, width }));
    expect(at(400)).toEqual(['Stale · 1 Jan 2026 11:05']);
    expect(at(120)).toEqual(['Stale · 11:05']);
    expect(at(60)).toEqual(['Stale']);
    expect((StaleBadge({ state: stale, theme, ctx, width: 60 })?.props.style as { whiteSpace: string; height: number })).toMatchObject({ whiteSpace: 'nowrap', height: 16 });
  });

  it('uses the warning color with lastError and the muted color without it', () => {
    const color = (state: SlotState<Quote>) => (StaleBadge({ state, theme, ctx: synced })?.props.style as { color: string }).color;
    expect(color(stale)).toBe(theme.colors.warning);
    expect(color({ status: 'stale', value: quote, observedAt: stale.observedAt })).toBe(theme.colors.muted);
  });

  it('shows only "Stale" when observedAt is not a valid date, and does not throw', () => {
    const bad: SlotState<Quote> = { status: 'stale', value: quote, observedAt: '' };
    expect(textsOf(StaleBadge({ state: bad, theme, ctx: synced }))).toEqual(['Stale']);
  });

  it('shows no time with ctx.now = null, and nothing for a state that is not stale', () => {
    expect(textsOf(StaleBadge({ state: stale, theme, ctx: unsynced }))).toEqual(['Stale']);
    expect(StaleBadge({ state: ok, theme, ctx: synced })).toBeNull();
  });
});

describe('registry', () => {
  it('accepts a widget made with defineWidget', () => {
    const widget = priceWidget(() => null);
    const registry: WidgetRegistry = { get: (type) => (type === widget.id ? widget : undefined), list: () => [widget] };
    const found = registry.get('price-test');
    expect(found).toBe(widget);
    // The renderer calls renderWidget with a widget of the registry.
    expect(textsOf(found === undefined ? null : renderWidget(found, props({ quote: unbound })))).toEqual(['No data source']);
  });
});
