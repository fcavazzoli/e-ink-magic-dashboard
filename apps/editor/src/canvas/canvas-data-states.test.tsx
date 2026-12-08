import { marketQuote } from '@magicdashboard/capabilities';
import type { Dashboard, SlotState } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ApiProvider } from '../api/api-context';
import { createEditorServices } from '../api/services';
import { Canvas, EditorDragProvider } from './canvas';
import { serverDataOf, type DashboardDataResponse } from './data-states';
import { DashboardEditorProvider } from './editor-context';

// Card 1.33: each data state shows differently on the canvas, with its reason in text.

const ctx = { now: new Date('2026-12-06T10:00:00.000Z'), locale: 'en-US', timeZone: 'UTC' };
const example = marketQuote.data.parse(marketQuote.examples.full);

const instance = (instanceId: string, providerId: string | null, x: number): Dashboard['widgets'][number] => ({
  instanceId: instanceId as Dashboard['widgets'][number]['instanceId'],
  widgetType: 'price',
  widgetVersion: 1,
  layout: { x, y: 0, w: 160, h: 120, zIndex: 0 },
  config: {},
  bindings: { quote: providerId === null ? null : { providerId: providerId as never, query: { symbol: 'BTC' } } },
});

const dashboard: Dashboard = {
  schemaVersion: 1,
  id: 'd-1' as Dashboard['id'],
  name: 'States',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [
    instance('ok', 'mock:market.quote', 0),
    instance('stale', 'mock:market.quote', 160),
    instance('error', 'mock:market.quote:error', 320),
    instance('loading', 'mock:market.quote:slow', 480),
    instance('unbound', null, 640),
  ],
  updatedAt: '2026-12-06T10:00:00.000Z',
};

const states: Record<string, SlotState<unknown>> = {
  ok: { status: 'ok', value: example, observedAt: '2026-12-06T09:59:00.000Z' },
  stale: { status: 'stale', value: example, observedAt: '2026-12-06T09:00:00.000Z', lastError: { code: 'timeout', message: 'no answer in 10 s' } },
  error: { status: 'error', error: { code: 'upstream', message: 'HTTP 503' } },
  loading: { status: 'loading' },
  unbound: { status: 'unbound' },
};

const response: DashboardDataResponse = {
  dashboardId: 'd-1',
  updatedAt: dashboard.updatedAt,
  active: true,
  instances: Object.entries(states).map(([instanceId, quote]) => ({ instanceId, status: 'available', slots: { quote } })),
};

const render = (answer: DashboardDataResponse) =>
  renderToStaticMarkup(
    <ApiProvider services={services}>
      <DashboardEditorProvider dashboard={dashboard} registry={registry} ctx={ctx} providers={null} providersError={false} server={serverDataOf(answer)}>
        <EditorDragProvider>
          <Canvas />
        </EditorDragProvider>
      </DashboardEditorProvider>
    </ApiProvider>,
  );

const services = createEditorServices({
  fetch: (() => Promise.reject(new Error('no network in this test'))) as typeof fetch,
  createEventSource: () => ({ readyState: 0, onopen: null, onmessage: null, onerror: null, close: () => undefined }),
  timers: { setTimeout: () => undefined, clearTimeout: () => undefined },
});

/** The text of an HTML fragment, without the tags. */
const textOf = (html: string) => html.replace(/<[^>]*>/g, '');

/** The frames of the canvas: the data state attribute, the badge text and the text of the widget drawing. */
const frames = (html: string) =>
  html
    .split('data-testid="widget-frame"')
    .slice(1)
    .map((frame) => ({
      state: /data-data-state="([a-z]+)"/.exec(frame)?.[1] ?? null,
      badge: /data-testid="data-state">([^<]*)</.exec(frame)?.[1] ?? null,
      tile: textOf(frame.slice(frame.indexOf('<div class="widget-tile"')).split('<span class="data-state-badge')[0]!),
    }));

describe('the data states on the canvas', () => {
  it('ok, stale, error, loading and unbound each show differently, and the badge tells the reason', () => {
    const html = render(response);
    const [ok, stale, error, loading, unbound] = frames(html);
    expect(ok).toEqual({ state: 'ok', badge: null, tile: expect.stringContaining('$97,250.50') });
    // A stale value keeps its data, with the stale badge of the SDK in the widget, and the reason on the frame.
    expect(stale).toEqual({ state: 'stale', badge: 'Stale · timeout', tile: expect.stringContaining('Stale · 09:00') });
    expect(stale?.tile).toContain('$97,250.50');
    // Required slots: the widget never gets these states; the tile of the SDK shows them.
    expect(error).toEqual({ state: 'error', badge: 'Error · upstream', tile: 'Service error' });
    expect(loading).toEqual({ state: 'loading', badge: 'Loading', tile: 'Loading…' });
    expect(unbound).toEqual({ state: 'unbound', badge: 'Unbound', tile: 'No data source' });
  });

  it.each([
    ['not_supported', 'Not offered by the service'],
    ['no_recent_data', 'No recent data'],
  ] as const)('the error %s of card 2.8 shows its code in the badge and its fixed text in the tile', (code, tile) => {
    const error: SlotState<unknown> = { status: 'error', error: { code, message: 'fixed text' } };
    const answer: DashboardDataResponse = {
      ...response,
      instances: Object.entries({ ...states, error }).map(([instanceId, quote]) => ({ instanceId, status: 'available', slots: { quote } })),
    };
    expect(frames(render(answer))[2]).toEqual({ state: 'error', badge: `Error · ${code}`, tile });
  });

  it('an answer of the server for a different version of the dashboard is not used: the canvas shows the local states', () => {
    const [ok, stale, error] = frames(render({ ...response, updatedAt: '2026-12-06T09:00:00.000Z' }));
    expect(ok?.state).toBe('ok');
    expect(stale?.state).toBe('ok');
    expect(error).toMatchObject({ state: 'error', badge: 'Error · upstream' });
  });
});
