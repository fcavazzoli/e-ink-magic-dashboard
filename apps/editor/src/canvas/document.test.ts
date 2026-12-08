import { dashboardWriteSchema, type Dashboard } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { describe, expect, it } from 'vitest';

import type { ProviderEntry } from '../providers/provider-options';
import { addBindingItem, addInstance, exampleDataCount, fromDashboard, moveInstance, placeFor, removeBindingItem, resizeInstance, resizeInstanceFrom, setConfig, setLayer, setProvider, setQuery, spansOf, toWriteBody, withRealProviders } from './document';

const price = registry.get('price')!;

const empty: Dashboard = {
  schemaVersion: 1,
  id: 'd-1' as Dashboard['id'],
  name: 'Prices',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [],
  updatedAt: '2026-12-06T10:00:00.000Z',
};

const withPrice = () => addInstance(fromDashboard(empty), price, 'new-1');

describe('a new widget instance', () => {
  it('has the default size of the widget, the first free place of the grid, a layer above the others and the default configuration', () => {
    const twice = addInstance(withPrice(), price, 'new-2');
    expect(twice.widgets.map((instance) => instance.layout)).toEqual([
      { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
      { x: 320, y: 0, w: 320, h: 160, zIndex: 1 },
    ]);
    expect(twice.widgets[0]?.config).toEqual({ layout: 'simple', changeWindow: '24h', frame: 'rule' });
  });

  it('without a provider list, has each slot bound to the mock of its capability, with a query that the capability accepts', () => {
    const [instance] = withPrice().widgets;
    expect(instance?.bindings).toEqual({ quote: { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'USD' } } });
    expect(price.data['quote']!.capability.query.strict().safeParse((instance?.bindings['quote'] as { query: unknown }).query).success).toBe(true);
  });

  it('is bound to the real provider of the capability that needs no credential, so a query of ETH gives ETH data', () => {
    const providers: ProviderEntry[] = [
      { id: 'mock:market.quote', name: { es: 'Ejemplo', en: 'Example' }, auth: { kind: 'none' }, capabilities: ['market.quote'] },
      { id: 'keyed', name: { es: 'Con clave', en: 'Keyed' }, auth: { kind: 'apiKey', optional: false }, capabilities: ['market.quote'] },
      { id: 'weather', name: { es: 'Clima', en: 'Weather' }, auth: { kind: 'none' }, capabilities: ['weather.current'] },
      { id: 'coinbase', name: { es: 'Coinbase', en: 'Coinbase' }, auth: { kind: 'none' }, capabilities: ['market.quote'] },
    ];
    const [instance] = addInstance(fromDashboard(empty), price, 'new-1', providers).widgets;
    expect(instance?.bindings).toEqual({ quote: { providerId: 'coinbase', query: { symbol: 'BTC', currency: 'USD' } } });
  });

  it('stays on the mock when the only real provider of the capability needs a credential', () => {
    const providers: ProviderEntry[] = [{ id: 'keyed', name: { es: 'Con clave', en: 'Keyed' }, auth: { kind: 'bearer', optional: false }, capabilities: ['market.quote'] }];
    const [instance] = addInstance(fromDashboard(empty), price, 'new-1', providers).widgets;
    expect((instance?.bindings['quote'] as { providerId: string }).providerId).toBe('mock:market.quote');
  });

  it('goes to the server without instanceId and without the editor key, in a body that the write schema accepts', () => {
    const body = toWriteBody(withPrice());
    expect(body.widgets[0]).not.toHaveProperty('instanceId');
    expect(body.widgets[0]).not.toHaveProperty('key');
    expect(dashboardWriteSchema.safeParse(body).success).toBe(true);
  });

  it('a saved instance keeps its instanceId in the body', () => {
    const saved: Dashboard = { ...empty, widgets: [{ ...toWriteBody(withPrice()).widgets[0]!, instanceId: 'abc' } as Dashboard['widgets'][number]] };
    expect(toWriteBody(fromDashboard(saved)).widgets[0]?.instanceId).toBe('abc');
  });
});

describe('layout changes stay valid for the server', () => {
  it('a move keeps the box inside the canvas', () => {
    const moved = moveInstance(withPrice(), 'new-1', { x: 700.4, y: -30 });
    expect(moved.widgets[0]?.layout).toMatchObject({ x: 480, y: 0 });
  });

  it('a resize keeps the size inside the limits of the widget and inside the canvas', () => {
    const small = resizeInstance(withPrice(), 'new-1', price, { w: 10, h: 10 });
    // The minimum of price is 160 × 90 px: 8 × 5 cells of 20 px.
    expect(small.widgets[0]?.layout).toMatchObject({ w: 160, h: 100 });
    const moved = moveInstance(small, 'new-1', { x: 605, y: 108 });
    expect(moved.widgets[0]?.layout).toMatchObject({ x: 600, y: 100 });
    expect(resizeInstance(moved, 'new-1', price, { w: 500, h: 500 }).widgets[0]?.layout).toMatchObject({ x: 600, y: 100, w: 200, h: 380 });
  });

  it('a move or a resize goes to whole cells of the grid', () => {
    const moved = moveInstance(withPrice(), 'new-1', { x: 127, y: 33 });
    expect(moved.widgets[0]?.layout).toMatchObject({ x: 120, y: 40 });
    expect(resizeInstance(moved, 'new-1', price, { w: 287, h: 245 }).widgets[0]?.layout).toMatchObject({ w: 280, h: 240 });
  });

  it('a box never covers a different box: the move or the resize does nothing', () => {
    const two = addInstance(withPrice(), price, 'new-2');
    expect(moveInstance(two, 'new-2', { x: 160, y: 80 })).toBe(two);
    expect(resizeInstance(two, 'new-1', price, { w: 480, h: 160 })).toBe(two);
    expect(moveInstance(two, 'new-2', { x: 320, y: 160 }).widgets[1]?.layout).toMatchObject({ x: 320, y: 160 });
  });

  it('a new widget takes its minimum size when its default size has no free place, and nothing when the grid is full', () => {
    let document = fromDashboard(empty);
    // Six boxes of 16 × 8 cells: the grid of 40 × 24 cells has 8 × 24 free cells left on the right.
    for (let index = 0; index < 6; index += 1) document = addInstance(document, price, `new-${index}`);
    expect(document.widgets.map((instance) => [instance.layout.x, instance.layout.y])).toEqual([
      [0, 0],
      [320, 0],
      [0, 160],
      [320, 160],
      [0, 320],
      [320, 320],
    ]);
    const small = addInstance(document, price, 'small');
    expect(small.widgets.at(-1)?.layout).toMatchObject({ x: 640, y: 0, w: 160, h: 100 });
    let full = small;
    // Three more of 160 × 100 px under it; the 80 px that are left are lower than the minimum.
    for (let index = 0; index < 3; index += 1) full = addInstance(full, price, `more-${index}`);
    expect(full.widgets.at(-1)?.layout).toMatchObject({ x: 640, y: 300 });
    expect(full.widgets).toHaveLength(10);
    expect(placeFor(full, price)).toBeNull();
    expect(addInstance(full, price, 'none')).toBe(full);
  });

  it('the spans of a widget come from its size limits', () => {
    expect(spansOf(price)).toEqual({ cols: { min: 8, max: 40 }, rows: { min: 5, max: 24 } });
  });

  it('a resize from the left or the top edge moves that edge and keeps the opposite edge in place', () => {
    const document = moveInstance(withPrice(), 'new-1', { x: 200, y: 100 });
    // The box is 200..520 × 100..260.
    const fromLeft = resizeInstanceFrom(document, 'new-1', price, 'w', { dx: -47, dy: 30 });
    expect(fromLeft.widgets[0]?.layout).toMatchObject({ x: 160, y: 100, w: 360, h: 160 });
    const fromTopLeft = resizeInstanceFrom(document, 'new-1', price, 'nw', { dx: 60, dy: -100 });
    expect(fromTopLeft.widgets[0]?.layout).toMatchObject({ x: 260, y: 0, w: 260, h: 260 });
  });

  it('a resize from an edge stops at the minimum size of the widget and at the edge of the canvas', () => {
    const document = moveInstance(withPrice(), 'new-1', { x: 200, y: 100 });
    // The left edge cannot pass the right edge minus 160 px, and the top edge cannot go above 0.
    expect(resizeInstanceFrom(document, 'new-1', price, 'w', { dx: 400, dy: 0 }).widgets[0]?.layout).toMatchObject({ x: 360, w: 160 });
    expect(resizeInstanceFrom(document, 'new-1', price, 'n', { dx: 0, dy: -500 }).widgets[0]?.layout).toMatchObject({ y: 0, h: 260 });
    expect(resizeInstanceFrom(document, 'new-1', price, 'e', { dx: 900, dy: 0 }).widgets[0]?.layout).toMatchObject({ x: 200, w: 600 });
    expect(resizeInstanceFrom(document, 'new-1', price, 's', { dx: 0, dy: -500 }).widgets[0]?.layout).toMatchObject({ y: 100, h: 100 });
  });

  it('a resize from an edge does nothing when the box would cover a different box', () => {
    const two = addInstance(withPrice(), price, 'new-2');
    // new-1 is at 0..320, new-2 at 320..640 on the same row.
    expect(resizeInstanceFrom(two, 'new-2', price, 'w', { dx: -40, dy: 0 })).toBe(two);
    expect(resizeInstanceFrom(two, 'new-2', price, 'e', { dx: 40, dy: 0 }).widgets[1]?.layout).toMatchObject({ x: 320, w: 360 });
  });

  it('a layer stays in 0..999', () => {
    expect(setLayer(withPrice(), 'new-1', 5000).widgets[0]?.layout.zIndex).toBe(999);
    expect(setLayer(withPrice(), 'new-1', -3).widgets[0]?.layout.zIndex).toBe(0);
  });

  it('a change that changes nothing gives the same document (no history entry)', () => {
    const document = withPrice();
    expect(moveInstance(document, 'new-1', { x: 0, y: 0 })).toBe(document);
    expect(moveInstance(document, 'unknown', { x: 10, y: 10 })).toBe(document);
  });
});

describe('configuration and query changes (card 1.30)', () => {
  it('a new configuration goes to the server in the body', () => {
    const changed = setConfig(withPrice(), 'new-1', { changeWindow: '7d' });
    expect(toWriteBody(changed).widgets[0]?.config).toEqual({ changeWindow: '7d' });
  });

  it('a new query changes only the query of its slot: the provider stays', () => {
    const changed = setQuery(withPrice(), 'new-1', 'quote', null, { symbol: 'BTC', currency: 'EUR' });
    expect(toWriteBody(changed).widgets[0]?.bindings).toEqual({ quote: { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'EUR' } } });
  });

  it('a new query of one item of a many slot changes only that item', () => {
    const document = withPrice();
    const two = { ...document, widgets: [{ ...document.widgets[0]!, bindings: { quote: [{ providerId: 'mock:market.quote', query: { symbol: 'BTC' } }, { providerId: 'mock:market.quote', query: { symbol: 'ETH' } }] } }] };
    const changed = setQuery(two, 'new-1', 'quote', 1, { symbol: 'SOL' });
    expect(changed.widgets[0]?.bindings['quote']).toEqual([
      { providerId: 'mock:market.quote', query: { symbol: 'BTC' } },
      { providerId: 'mock:market.quote', query: { symbol: 'SOL' } },
    ]);
    expect(setQuery(two, 'new-1', 'quote', 5, { symbol: 'SOL' })).toBe(two);
  });

  it('the same value in a different key order, or a slot with no binding, gives the same document (no history entry)', () => {
    const document = withPrice();
    expect(setConfig(document, 'new-1', { frame: 'rule', changeWindow: '24h', layout: 'simple' })).toBe(document);
    expect(setQuery(document, 'new-1', 'quote', null, { currency: 'USD', symbol: 'BTC' })).toBe(document);
    expect(setQuery(document, 'new-1', 'missing', null, { symbol: 'ETH' })).toBe(document);
  });
});

describe('a list slot (watchlist, ADR-0025)', () => {
  const watchlist = registry.get('watchlist')!;
  const quotes = watchlist.data['quotes']!;
  const coinbase: ProviderEntry = { id: 'coinbase', name: { es: 'Coinbase', en: 'Coinbase' }, auth: { kind: 'none' }, capabilities: ['market.quote'] };
  const withList = () => addInstance(fromDashboard(empty), watchlist, 'new-1', [coinbase]);
  const itemsOf = (document: ReturnType<typeof withList>) => document.widgets[0]?.bindings['quotes'] as { providerId: string; query: { symbol: string } }[];

  it('a new watchlist has a list of one quote on the real provider', () => {
    expect(itemsOf(withList())).toEqual([{ providerId: 'coinbase', query: { symbol: 'BTC', currency: 'USD' } }]);
  });

  it('"Add" puts a new item at the end, on the provider of the last item, and the body is valid for the server', () => {
    const custom = setProvider(withList(), 'new-1', 'quotes', 0, 'mock:market.quote');
    const added = addBindingItem(custom, 'new-1', 'quotes', quotes, [coinbase]);
    expect(itemsOf(added)).toEqual([
      { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'USD' } },
      { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'USD' } },
    ]);
    expect(dashboardWriteSchema.safeParse(toWriteBody(added)).success).toBe(true);
  });

  it('"Add" does nothing when the list has max items, or for a slot with one binding', () => {
    let document = withList();
    for (let n = 1; n < quotes.max!; n += 1) document = addBindingItem(document, 'new-1', 'quotes', quotes, [coinbase]);
    expect(itemsOf(document)).toHaveLength(quotes.max!);
    expect(addBindingItem(document, 'new-1', 'quotes', quotes, [coinbase])).toBe(document);
    const single = withPrice();
    expect(addBindingItem(single, 'new-1', 'quote', price.data['quote']!, [coinbase])).toBe(single);
  });

  it('"Remove" takes out only that item, and can leave an empty list', () => {
    const two = setQuery(addBindingItem(withList(), 'new-1', 'quotes', quotes, [coinbase]), 'new-1', 'quotes', 1, { symbol: 'ETH', currency: 'USD' });
    const removed = removeBindingItem(two, 'new-1', 'quotes', 0);
    expect(itemsOf(removed).map((item) => item.query.symbol)).toEqual(['ETH']);
    expect(itemsOf(removeBindingItem(removed, 'new-1', 'quotes', 0))).toEqual([]);
    expect(removeBindingItem(two, 'new-1', 'quotes', 7)).toBe(two);
  });
});

describe('a dashboard with example data', () => {
  const coinbase: ProviderEntry = { id: 'coinbase', name: { es: 'Coinbase', en: 'Coinbase' }, auth: { kind: 'none' }, capabilities: ['market.quote'] };
  const eth = () => setQuery(addInstance(withPrice(), price, 'new-2'), 'new-2', 'quote', null, { symbol: 'ETH', currency: 'USD' });

  it('counts each widget that shows example data', () => {
    expect(exampleDataCount(eth().widgets)).toBe(2);
    expect(exampleDataCount(addInstance(fromDashboard(empty), price, 'new-1', [coinbase]).widgets)).toBe(0);
  });

  it('with "use real data", gets the real provider and keeps each query, so the ETH widget shows ETH', () => {
    const real = withRealProviders(eth(), [coinbase]);
    expect(real.widgets.map((instance) => instance.bindings['quote'])).toEqual([
      { providerId: 'coinbase', query: { symbol: 'BTC', currency: 'USD' } },
      { providerId: 'coinbase', query: { symbol: 'ETH', currency: 'USD' } },
    ]);
    expect(exampleDataCount(real.widgets)).toBe(0);
  });

  it('with "use real data", also replaces a variant of the example provider (minimal, error, slow)', () => {
    const minimal = setProvider(withPrice(), 'new-1', 'quote', null, 'mock:market.quote:minimal');
    expect(exampleDataCount(minimal.widgets)).toBe(1);
    expect(withRealProviders(minimal, [coinbase]).widgets[0]?.bindings['quote']).toMatchObject({ providerId: 'coinbase' });
  });

  it('stays the same when no real provider without a credential gives the capability', () => {
    const document = eth();
    const keyed: ProviderEntry = { ...coinbase, id: 'keyed', auth: { kind: 'apiKey', optional: false } };
    expect(withRealProviders(document, [keyed])).toBe(document);
    expect(withRealProviders(document, null)).toBe(document);
  });
});
