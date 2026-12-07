import { dashboardWriteSchema, type Dashboard } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { describe, expect, it } from 'vitest';

import type { ProviderEntry } from '../providers/provider-options';
import { addInstance, fromDashboard, moveInstance, resizeInstance, setConfig, setLayer, setQuery, toWriteBody } from './document';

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
  it('has the default size of the widget, a layer above the others and the default configuration', () => {
    const twice = addInstance(withPrice(), price, 'new-2');
    expect(twice.widgets.map((instance) => instance.layout)).toEqual([
      { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
      { x: 0, y: 0, w: 320, h: 160, zIndex: 1 },
    ]);
    expect(twice.widgets[0]?.config).toEqual({ changeWindow: '24h' });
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
    expect(small.widgets[0]?.layout).toMatchObject({ w: 160, h: 90 });
    const moved = moveInstance(small, 'new-1', { x: 600, y: 100 });
    expect(resizeInstance(moved, 'new-1', price, { w: 500, h: 500 }).widgets[0]?.layout).toMatchObject({ x: 600, w: 200, h: 380 });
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
    expect(setConfig(document, 'new-1', { changeWindow: '24h' })).toBe(document);
    expect(setQuery(document, 'new-1', 'quote', null, { currency: 'USD', symbol: 'BTC' })).toBe(document);
    expect(setQuery(document, 'new-1', 'missing', null, { symbol: 'ETH' })).toBe(document);
  });
});
