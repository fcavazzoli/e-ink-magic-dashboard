import type { Dashboard } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { instanceDataView, serverDataOf } from './data-states';
import { addInstance, fromDashboard } from './document';
import { WidgetTile } from './widget-tile';

const empty: Dashboard = {
  schemaVersion: 1,
  id: 'd-1' as Dashboard['id'],
  name: 'Prices',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [],
  updatedAt: '2026-12-06T10:00:00.000Z',
};

describe('a new price widget on the canvas', () => {
  it('shows the example data of the mock with no configuration, in the fonts of packages/fonts', () => {
    const price = registry.get('price')!;
    const instance = addInstance(fromDashboard(empty), price, 'new-1').widgets[0]!;
    const ctx = { now: new Date('2026-12-06T10:00:00.000Z'), locale: 'en-US', timeZone: 'UTC' };
    const { data } = instanceDataView(instance, undefined, price, serverDataOf(null), ctx);
    const html = renderToStaticMarkup(<WidgetTile instance={instance} widget={price} data={data} w={320} h={160} ctx={ctx} />);
    expect(html).toContain('BTC');
    expect(html).toContain('$97,250.50');
    expect(html).toContain('▼ -1.85%');
    expect(html).toContain('font-family:Inter;font-weight:400');
    expect(html).toContain('font-family:inter-700');
    // The example icon is an external URL: the canvas does not load it.
    expect(html).not.toContain('<img');
  });
});

describe('a widget whose nested component fails', () => {
  it('shows the error tile in its box, and the editor does not crash', () => {
    const ctx = { now: new Date('2026-12-06T10:00:00.000Z'), locale: 'en-US', timeZone: 'UTC' };
    const price = registry.get('price')!;
    const Row = (): unknown => {
      throw new TypeError('cannot read the change of the minimal example');
    };
    const failing = { ...price, render: () => ({ type: 'div', props: { style: {}, children: { type: Row, props: {}, key: null } }, key: null }) } as unknown as typeof price;
    const instance = addInstance(fromDashboard(empty), price, 'new-1').widgets[0]!;
    const errorTile = renderToStaticMarkup(
      <WidgetTile
        instance={instance}
        widget={failing}
        data={instanceDataView(instance, undefined, price, serverDataOf(null), ctx).data}
        w={320}
        h={160}
        ctx={ctx}
      />,
    );
    expect(errorTile).toContain('>Error<');
  });
});
