import { dashboardWriteSchema, type Dashboard } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { describe, expect, it } from 'vitest';

import { addInstance, fromDashboard, moveInstance, resizeInstance, setLayer, toWriteBody } from './document';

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

  it('has each slot bound to the mock of its capability, with a query that the capability accepts', () => {
    const [instance] = withPrice().widgets;
    expect(instance?.bindings).toEqual({ quote: { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'USD' } } });
    expect(price.data['quote']!.capability.query.strict().safeParse((instance?.bindings['quote'] as { query: unknown }).query).success).toBe(true);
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
