import { marketQuote } from '@magicdashboard/capabilities';
import type { Ctx } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { describe, expect, it } from 'vitest';

import type { DraftInstance } from './document';
import { slotDataOf } from './slot-data';

const price = registry.get('price')!;
const ctx: Ctx = { now: new Date('2026-12-06T10:00:00.000Z'), locale: 'en-US', timeZone: 'UTC' };

const bound = (providerId: string | null): DraftInstance => ({
  key: 'k',
  widgetType: 'price',
  widgetVersion: 1,
  layout: { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
  config: {},
  bindings: { quote: providerId === null ? null : { providerId, query: { symbol: 'BTC' } } },
});

describe('the slot data of the canvas', () => {
  it('a slot bound to the mock shows the full example of the capability, as the mock of the server returns it', () => {
    expect(slotDataOf(bound('mock:market.quote'), price, ctx)).toEqual({
      quote: { status: 'ok', value: marketQuote.data.parse(marketQuote.examples.full), observedAt: '2026-12-06T10:00:00.000Z' },
    });
  });

  it.each([
    ['mock:market.quote:minimal', 'ok'],
    ['mock:market.quote:error', 'error'],
    ['mock:market.quote:slow', 'loading'],
    ['coingecko', 'loading'],
  ])('a slot bound to %s is %s', (providerId, status) => {
    expect(slotDataOf(bound(providerId), price, ctx)['quote']).toMatchObject({ status });
  });

  it('an unbound slot has no data, so the widget shows the unbound tile', () => {
    expect(slotDataOf(bound(null), price, ctx)).toEqual({});
  });
});
