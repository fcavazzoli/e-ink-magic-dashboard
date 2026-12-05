import { describe, expect, it } from 'vitest';
import { defineCapability, marketQuote, snapshotKey } from '@magicdashboard/capabilities';
import { defineWidget, slot, z, type AnyWidget } from '@magicdashboard/sdk/widget';
import type { CapabilityId, ProviderId, Snapshot, SnapshotKey, WidgetInstance } from '@magicdashboard/types';
import { btc, catalogOf, ctx, dashboardOf, providers, quoteInstance, registry } from '../test-support.js';
import { readInstance } from './read.js';
import { resolveSlots } from './resolve.js';

const id = (value: string) => value as WidgetInstance['instanceId'];
const data = marketQuote.examples.full;

/** A successful snapshot of `binding`, fetched `minutesAgo` before `ctx.now`. */
const snapshotOf = (binding: { providerId: ProviderId; query: Record<string, unknown> }, minutesAgo: number): Snapshot => {
  const at = new Date(Date.parse('2026-12-04T12:00:00Z') - minutesAgo * 60_000).toISOString();
  return {
    key: snapshotKey(marketQuote, binding),
    providerId: binding.providerId,
    capabilityId: marketQuote.id,
    value: { data, dataHash: 'h', observedAt: at, fetchedAt: at },
    lastAttemptAt: at,
    lastError: null,
    seq: 1,
  };
};

const mapOf = (...snapshots: Snapshot[]): ReadonlyMap<SnapshotKey, Snapshot> => new Map(snapshots.map((s) => [s.key, s]));
const options = { registry, providers, ctx };

describe('resolveSlots', () => {
  it('gives one ok and one stale to two widgets with the same key and a different maxAgeMs', () => {
    const quote = quoteInstance({ instanceId: id('q1') });
    // The same query, once without the default currency: snapshotKey gives the same key.
    const ticker = quoteInstance({
      instanceId: id('t1'),
      widgetType: 'ticker',
      widgetVersion: 1,
      config: {},
      bindings: { quote: { ...btc, query: { symbol: 'BTC', currency: 'USD' } } },
    });
    const slots = resolveSlots(dashboardOf(quote, ticker), mapOf(snapshotOf(btc, 5)), options);
    expect(slots.get(id('q1'))).toEqual({ quote: { status: 'ok', value: data, observedAt: expect.any(String) } });
    expect(slots.get(id('t1'))).toEqual({ quote: { status: 'stale', value: data, observedAt: expect.any(String) } });
  });

  it('passes observedAt of the snapshot as it is', () => {
    const snapshot = snapshotOf(btc, 1);
    const slots = resolveSlots(dashboardOf(quoteInstance()), mapOf(snapshot), options);
    expect(slots.get(id('q1'))?.['quote']).toMatchObject({ observedAt: snapshot.value?.observedAt });
  });

  it('gives loading to a bound slot without a snapshot, and unbound to a null binding', () => {
    const unbound = quoteInstance({ instanceId: id('q2'), bindings: { quote: null } });
    const slots = resolveSlots(dashboardOf(quoteInstance(), unbound), new Map(), options);
    expect(slots.get(id('q1'))).toEqual({ quote: { status: 'loading' } });
    expect(slots.get(id('q2'))).toEqual({ quote: { status: 'unbound' } });
  });

  it('gives a list of states to a many slot, with unbound for a binding that the catalog does not provide', () => {
    const eth = { ...btc, query: { symbol: 'ETH' } };
    const watchlist = quoteInstance({
      instanceId: id('w1'),
      widgetType: 'watchlist',
      widgetVersion: 1,
      config: {},
      bindings: { quotes: [btc, { ...eth, providerId: 'gone' as ProviderId }, eth] },
    });
    const slots = resolveSlots(dashboardOf(watchlist), mapOf(snapshotOf(btc, 1)), options);
    // max = 2: the third binding is not used.
    expect(slots.get(id('w1'))).toEqual({ quotes: [expect.objectContaining({ status: 'ok' }), { status: 'unbound' }] });
  });

  it('gives no entry to a not available instance, and the renderer draws its tile', () => {
    const removed = quoteInstance({ instanceId: id('r1'), widgetType: 'removed' });
    const newer = quoteInstance({ instanceId: id('n1'), widgetVersion: 3 });
    const slots = resolveSlots(dashboardOf(removed, newer, quoteInstance()), new Map(), options);
    expect([...slots.keys()]).toEqual([id('q1')]);
  });
});

describe('readInstance', () => {
  const deps = { registry, providers };

  it('makes an unknown widgetType and a widgetVersion newer than the code "not available"', () => {
    expect(readInstance(quoteInstance({ widgetType: 'removed' }), deps)).toEqual({ status: 'not-available', reason: 'unknown-widget' });
    expect(readInstance(quoteInstance({ widgetVersion: 3 }), deps)).toEqual({ status: 'not-available', reason: 'newer-version' });
  });

  it('keeps an instance with an older widgetVersion available (the migration of card 1.14 runs before)', () => {
    expect(readInstance(quoteInstance({ widgetVersion: 1 }), deps).status).toBe('available');
  });

  const slotOf = (binding: WidgetInstance['bindings'][string], catalog = providers) => {
    const view = readInstance(quoteInstance({ bindings: { quote: binding } }), { registry, providers: catalog });
    return view.status === 'available' ? view.slots['quote'] : 'not-available';
  };

  it('makes a binding unbound when its provider does not exist now', () => {
    expect(slotOf({ ...btc, providerId: 'gone' as ProviderId })).toBeNull();
  });

  it('makes a binding unbound when its provider does not provide the capability now', () => {
    expect(slotOf(btc, catalogOf({ coingecko: ['weather.current'] }))).toBeNull();
  });

  it('asks the catalog also for the mock providers', () => {
    const mock = { providerId: 'mock:market.quote' as ProviderId, query: { symbol: 'BTC' } };
    expect(slotOf(mock)).toEqual({ binding: mock, key: snapshotKey(marketQuote, mock) });
    expect(slotOf(mock, catalogOf({}))).toBeNull();
  });

  it('makes a binding unbound when its query does not validate now, or when its shape does not match the slot', () => {
    expect(slotOf({ ...btc, query: { symbol: 'not valid' } })).toBeNull();
    expect(slotOf([btc])).toBeNull();
  });

  it('does not hide an error of a capability as unbound', () => {
    const broken = defineCapability({
      id: 'test.broken',
      query: z.object({
        symbol: z.string().transform((): string => {
          throw new TypeError('bug in the capability');
        }),
      }),
      data: z.object({}),
      examples: { full: {}, minimal: {} },
    });
    const widget = defineWidget({
      id: 'broken',
      version: 1,
      name: { es: 'Roto', en: 'Broken' },
      data: { value: slot(broken) },
      config: z.object({}),
      size: { min: { w: 50, h: 50 }, default: { w: 100, h: 50 }, max: { w: 800, h: 480 } },
      freshness: { maxAgeMs: 60_000 },
      render: () => ({ type: 'div', props: {}, key: null }),
    }) as unknown as AnyWidget;
    const instance = quoteInstance({ widgetType: 'broken', widgetVersion: 1, config: {}, bindings: { value: btc } });
    const brokenDeps = {
      registry: { get: () => widget, list: () => [widget] },
      providers: catalogOf({ coingecko: ['test.broken'] }),
    };
    expect(() => readInstance(instance, brokenDeps)).toThrow('bug in the capability');
  });

  it('never changes the stored instance', () => {
    const instance = quoteInstance({ bindings: { quote: { ...btc, providerId: 'gone' as ProviderId } } });
    const before: unknown = JSON.parse(JSON.stringify(instance));
    readInstance(instance, deps);
    resolveSlots(dashboardOf(instance), new Map(), { ...deps, ctx });
    expect(instance).toEqual(before);
  });

  it('passes the capability id of the slot to the catalog', () => {
    const asked: [string, string][] = [];
    const spy = { provides: (p: ProviderId, c: CapabilityId) => (asked.push([p, c]), true) };
    readInstance(quoteInstance(), { registry, providers: spy });
    expect(asked).toEqual([['coingecko', 'market.quote']]);
  });
});
