import { marketQuote } from '@magicdashboard/capabilities';
import { slot, type AnyWidget } from '@magicdashboard/sdk/widget';
import type { Ctx, SlotState } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { describe, expect, it } from 'vitest';

import { instanceDataView, serverDataOf, summaryLabel, waitsForServer, type DashboardDataResponse } from './data-states';
import type { DraftInstance } from './document';

const price = registry.get('price')!;
const ctx: Ctx = { now: new Date('2026-12-06T10:00:00.000Z'), locale: 'en-US', timeZone: 'UTC' };
const example = marketQuote.data.parse(marketQuote.examples.full);

const bound = (providerId: string | null, symbol = 'BTC'): DraftInstance => ({
  key: 'i-1',
  widgetType: 'price',
  widgetVersion: 1,
  layout: { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
  config: {},
  bindings: { quote: providerId === null ? null : { providerId, query: { symbol } } },
});

const serverWith = (quote: SlotState<unknown>, active = true) =>
  serverDataOf({ dashboardId: 'd-1', updatedAt: '2026-12-06T10:00:00.000Z', active, instances: [{ instanceId: 'i-1', status: 'available', slots: { quote } }] } satisfies DashboardDataResponse);

const NO_SERVER = serverDataOf(null);

describe('an unsaved widget: the local states of card 1.29', () => {
  it('a slot bound to the mock shows the full example of the capability, as the mock of the server returns it', () => {
    const view = instanceDataView(bound('mock:market.quote'), undefined, price, NO_SERVER, ctx);
    expect(view.data).toEqual({ quote: { status: 'ok', value: example, observedAt: '2026-12-06T10:00:00.000Z' } });
    expect(view.slots['quote']).toMatchObject({ source: 'unsaved' });
    expect(view.summary).toBeNull();
  });

  it('a slot bound to the mock names the asset of its query, as the mock of the server does', () => {
    const view = instanceDataView(bound('mock:market.quote', 'SOL'), undefined, price, NO_SERVER, ctx);
    expect(view.data['quote']).toMatchObject({ status: 'ok', value: { symbol: 'SOL', price: example.price } });
  });

  it.each([
    ['mock:market.quote:minimal', 'ok'],
    ['mock:market.quote:error', 'error'],
    ['mock:market.quote:slow', 'loading'],
    ['coingecko', 'loading'],
  ])('a slot bound to %s is %s', (providerId, status) => {
    expect(instanceDataView(bound(providerId), undefined, price, NO_SERVER, ctx).data['quote']).toMatchObject({ status });
  });

  it('an unbound slot has no data, so the SDK draws the unbound tile, and the canvas marks it unbound', () => {
    const view = instanceDataView(bound(null), undefined, price, NO_SERVER, ctx);
    expect(view.data).toEqual({});
    expect(view.summary).toEqual({ status: 'unbound', reason: null });
  });
});

describe('a saved widget: the state of the server', () => {
  it('shows the error of the server with its code, also where the local mock would show data', () => {
    const instance = bound('mock:market.quote');
    const view = instanceDataView(instance, instance, price, serverWith({ status: 'error', error: { code: 'timeout', message: 'no answer' } }), ctx);
    expect(view.data['quote']).toEqual({ status: 'error', error: { code: 'timeout', message: 'no answer' } });
    expect(view.slots['quote']).toMatchObject({ source: 'server' });
    expect(summaryLabel(view.summary!)).toBe('Error · timeout');
  });

  it('a stale value keeps its data; the reason is the code of lastError, or expired without one', () => {
    const instance = bound('mock:market.quote');
    const failed = instanceDataView(
      instance,
      instance,
      price,
      serverWith({ status: 'stale', value: example, observedAt: '2026-12-06T09:00:00.000Z', lastError: { code: 'rate_limited', message: '429' } }),
      ctx,
    );
    expect(failed.data['quote']).toMatchObject({ status: 'stale', value: example });
    expect(summaryLabel(failed.summary!)).toBe('Stale · rate_limited');
    const expired = instanceDataView(instance, instance, price, serverWith({ status: 'stale', value: example, observedAt: '2026-12-06T09:00:00.000Z' }), ctx);
    expect(summaryLabel(expired.summary!)).toBe('Stale · expired');
  });

  it('a binding that changed since the save shows the local state: the server has only the saved binding', () => {
    const saved = bound('mock:market.quote');
    const view = instanceDataView(bound('mock:market.quote:error'), saved, price, serverWith({ status: 'ok', value: example, observedAt: '2026-12-06T09:00:00.000Z' }), ctx);
    expect(view.data['quote']).toMatchObject({ status: 'error', error: { code: 'upstream' } });
    expect(view.slots['quote']).toMatchObject({ source: 'unsaved' });
    // A new query is a new binding too.
    expect(instanceDataView(bound('mock:market.quote', 'ETH'), saved, price, serverWith({ status: 'loading' }), ctx).slots['quote']).toMatchObject({ source: 'unsaved' });
  });

  it('a change of the configuration or the layout keeps the state of the server', () => {
    const saved = bound('mock:market.quote');
    const edited: DraftInstance = { ...saved, config: { changeWindow: '7d' }, layout: { ...saved.layout, x: 100 } };
    expect(instanceDataView(edited, saved, price, serverWith({ status: 'loading' }), ctx).slots['quote']).toEqual({ state: { status: 'loading' }, source: 'server' });
  });

  it('on a dashboard that is not active, a binding that the server never requested shows the local state', () => {
    const instance = bound('mock:market.quote');
    const view = instanceDataView(instance, instance, price, serverWith({ status: 'loading' }, false), ctx);
    expect(view.data['quote']).toMatchObject({ status: 'ok', value: example });
    expect(view.slots['quote']).toMatchObject({ source: 'inactive' });
    // A key that a different dashboard shares has a state: the server state shows.
    expect(instanceDataView(instance, instance, price, serverWith({ status: 'error', error: { code: 'network', message: 'x' } }, false), ctx).slots['quote']).toMatchObject({
      source: 'server',
      state: { status: 'error' },
    });
  });

  it('a value that does not validate against the capability of the editor is an error with the code schema', () => {
    const instance = bound('mock:market.quote');
    const view = instanceDataView(instance, instance, price, serverWith({ status: 'ok', value: { nope: true }, observedAt: '2026-12-06T09:00:00.000Z' }), ctx);
    expect(view.data['quote']).toMatchObject({ status: 'error', error: { code: 'schema' } });
  });

  it('the editor waits for the server only while a saved binding of the active dashboard is loading on the server', () => {
    const instance = bound('mock:market.quote');
    expect(waitsForServer([instanceDataView(instance, instance, price, serverWith({ status: 'loading' }), ctx)])).toBe(true);
    expect(waitsForServer([instanceDataView(instance, instance, price, serverWith({ status: 'loading' }, false), ctx)])).toBe(false);
    expect(waitsForServer([instanceDataView(bound('mock:market.quote:slow'), undefined, price, NO_SERVER, ctx)])).toBe(false);
  });
});

// Two required slots and one optional slot: only `data` counts for the data states.
const pair: AnyWidget = { ...price, data: { a: slot(marketQuote), b: slot(marketQuote), extra: slot(marketQuote, { optional: true }) } };
const BTC = { providerId: 'mock:market.quote', query: { symbol: 'BTC' } };
const SLOW = { providerId: 'mock:market.quote:slow', query: { symbol: 'BTC' } };
const pairInstance = (bindings: DraftInstance['bindings']): DraftInstance => ({ ...bound(null), widgetType: 'pair', bindings });
const pairServer = (slots: Record<string, SlotState<unknown>>) =>
  serverDataOf({ dashboardId: 'd-1', updatedAt: '2026-12-06T10:00:00.000Z', active: true, instances: [{ instanceId: 'i-1', status: 'available', slots }] });

describe('the mark of the canvas names the tile that the SDK draws', () => {
  it('a required slot with no binding wins over a required slot that loads: the SDK draws the unbound tile', () => {
    const view = instanceDataView(pairInstance({ a: null, b: SLOW, extra: null }), undefined, pair, NO_SERVER, ctx);
    expect(view.summary).toEqual({ status: 'unbound', reason: null });
  });

  it('a required slot with no binding wins over a stale value: a stale value never stops the render', () => {
    const instance = pairInstance({ a: null, b: BTC, extra: null });
    const view = instanceDataView(instance, instance, pair, pairServer({ b: { status: 'stale', value: example, observedAt: '2026-12-06T09:00:00.000Z' } }), ctx);
    expect(view.summary).toEqual({ status: 'unbound', reason: null });
  });

  it('an error of a required slot wins over a required slot with no binding, as in the SDK', () => {
    const instance = pairInstance({ a: null, b: BTC, extra: null });
    const view = instanceDataView(instance, instance, pair, pairServer({ b: { status: 'error', error: { code: 'timeout', message: 'no answer' } } }), ctx);
    expect(view.summary).toEqual({ status: 'error', reason: 'timeout' });
  });

  it('an optional slot with no binding is not marked: the widget draws it on purpose', () => {
    const view = instanceDataView(pairInstance({ a: BTC, b: BTC, extra: null }), undefined, pair, NO_SERVER, ctx);
    expect(view.data).not.toHaveProperty('extra');
    expect(view.summary).toBeNull();
  });

  it('with no slot that stops the render, a stale value is marked', () => {
    const instance = pairInstance({ a: BTC, b: BTC, extra: null });
    const view = instanceDataView(
      instance,
      instance,
      pair,
      pairServer({ a: { status: 'ok', value: example, observedAt: '2026-12-06T10:00:00.000Z' }, b: { status: 'stale', value: example, observedAt: '2026-12-06T09:00:00.000Z' } }),
      ctx,
    );
    expect(summaryLabel(view.summary!)).toBe('Stale · expired');
  });
});

describe('a saved instance that the server does not draw', () => {
  const notAvailable = (reason: string) =>
    serverDataOf({ dashboardId: 'd-1', updatedAt: '2026-12-06T10:00:00.000Z', active: true, instances: [{ instanceId: 'i-1', status: 'not-available', reason, slots: null }] });

  it('is marked "not available" with the reason of the server, also where the local mock has data', () => {
    const instance = bound('mock:market.quote');
    const view = instanceDataView(instance, instance, price, notAvailable('newer-version'), ctx);
    expect(view.summary).toEqual({ status: 'not-available', reason: 'newer-version' });
    expect(summaryLabel(view.summary!)).toBe('Not available · newer-version');
  });

  it('a new instance that is not saved yet is not marked: the server does not know it', () => {
    const view = instanceDataView(bound('mock:market.quote'), undefined, price, notAvailable('newer-version'), ctx);
    expect(view.summary).toBeNull();
  });
});

describe('a clock bound to the system provider', () => {
  const clock = registry.get('clock')!;
  const clockAt = (stepMinutes: number): DraftInstance => ({
    key: 'c-1',
    widgetType: 'clock',
    widgetVersion: 1,
    layout: { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
    config: {},
    bindings: { main: { providerId: 'system', query: { stepMinutes } } },
  });
  const at = { ...ctx, now: new Date('2026-12-06T10:13:42.000Z') };

  it('shows the time of the editor before the save, rounded down to the step, with no loading mark', () => {
    const view = instanceDataView(clockAt(5), undefined, clock, NO_SERVER, at);
    expect(view.data['main']).toMatchObject({ status: 'ok', value: { time: '2026-12-06T10:10:00.000Z' } });
    expect(view.summary).toBeNull();
    expect(instanceDataView(clockAt(15), undefined, clock, NO_SERVER, at).data['main']).toMatchObject({ value: { time: '2026-12-06T10:00:00.000Z' } });
  });

  it('shows the time of the editor on a saved dashboard that is not active', () => {
    const instance = clockAt(5);
    const inactive = serverDataOf({ dashboardId: 'd-1', updatedAt: '2026-12-06T10:00:00.000Z', active: false, instances: [{ instanceId: 'c-1', status: 'available', slots: { main: { status: 'loading' } } }] });
    expect(instanceDataView(instance, instance, clock, inactive, at).slots['main']).toMatchObject({ source: 'inactive', state: { status: 'ok' } });
  });
});
