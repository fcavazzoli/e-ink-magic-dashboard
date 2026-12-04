import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bindingSchema } from '@magicdashboard/types';
import { canonicalJson, defineCapability, marketQuote, snapshotKey } from './index.js';

// A binding as the dashboard schema gives it (branded ids, not casts).
const binding = (input: { providerId?: string; connectionId?: string; query: Record<string, unknown> }) =>
  bindingSchema.parse({ providerId: 'coingecko', ...input });

describe('snapshotKey', () => {
  it('normalizes a query without currency with USD: same key as a query with USD', () => {
    expect(snapshotKey(marketQuote, binding({ query: { symbol: 'BTC' } }))).toBe(
      snapshotKey(marketQuote, binding({ query: { symbol: 'BTC', currency: 'USD' } })),
    );
  });

  it('gives the same key for the same query keys in a different order', () => {
    expect(snapshotKey(marketQuote, binding({ query: { currency: 'EUR', symbol: 'ETH' } }))).toBe(
      snapshotKey(marketQuote, binding({ query: { symbol: 'ETH', currency: 'EUR' } })),
    );
  });

  it('keeps the input order of record fields out of the key (sorted keys at each level)', () => {
    // Zod rebuilds a z.object in schema order, but keeps the input order of a z.record.
    const tagged = defineCapability({
      id: 'test.tagged',
      query: z.object({ tags: z.record(z.string(), z.number()) }),
      data: z.object({}),
      examples: { full: {}, minimal: {} },
    });
    expect(snapshotKey(tagged, binding({ query: { tags: { b: 2, a: 1 } } }))).toBe(
      snapshotKey(tagged, binding({ query: { tags: { a: 1, b: 2 } } })),
    );
  });

  it('leaves out query fields that the schema does not know', () => {
    expect(snapshotKey(marketQuote, binding({ query: { symbol: 'BTC', extra: 1 } }))).toBe(
      snapshotKey(marketQuote, binding({ query: { symbol: 'BTC' } })),
    );
  });

  it.each([
    ['a different symbol', { query: { symbol: 'ETH' } }],
    ['a different currency', { query: { symbol: 'BTC', currency: 'EUR' } }],
    ['a different provider', { providerId: 'coinmarketcap', query: { symbol: 'BTC' } }],
    ['a connection', { connectionId: 'conn-1', query: { symbol: 'BTC' } }],
  ])('gives a different key for %s', (_name, input) => {
    expect(snapshotKey(marketQuote, binding(input))).not.toBe(
      snapshotKey(marketQuote, binding({ query: { symbol: 'BTC' } })),
    );
  });

  it('gives a different key for a different capability with the same query', () => {
    const other = defineCapability({ ...marketQuote, id: 'market.quote.v2' });
    expect(snapshotKey(other, binding({ query: { symbol: 'BTC' } }))).not.toBe(
      snapshotKey(marketQuote, binding({ query: { symbol: 'BTC' } })),
    );
  });

  it('makes a persisted key in a fixed format', () => {
    expect(snapshotKey(marketQuote, binding({ query: { symbol: 'BTC' } }))).toBe(
      '{"capabilityId":"market.quote","connectionId":null,"providerId":"coingecko","query":{"currency":"USD","symbol":"BTC"}}',
    );
  });

  it('gives a different key for queries with different dates (the date is written with toJSON)', () => {
    const since = defineCapability({
      id: 'test.since',
      query: z.object({ since: z.coerce.date() }),
      data: z.object({}),
      examples: { full: {}, minimal: {} },
    });
    expect(snapshotKey(since, binding({ query: { since: '2020-01-01' } }))).not.toBe(
      snapshotKey(since, binding({ query: { since: '2024-01-01' } })),
    );
  });

  it('rejects a query that does not validate and names the field', () => {
    expect(() => snapshotKey(marketQuote, binding({ query: { symbol: 'btc' } }))).toThrow(
      expect.objectContaining({ issues: [expect.objectContaining({ path: ['symbol'] })] }),
    );
  });
});

describe('canonicalJson', () => {
  it('sorts the keys of nested objects and keeps the order of arrays', () => {
    expect(canonicalJson({ b: [{ d: 1, c: 2 }, 3], a: 'x' })).toBe('{"a":"x","b":[{"c":2,"d":1},3]}');
  });

  it('leaves out undefined properties and writes undefined array items as null, as JSON.stringify', () => {
    const value = { a: undefined, b: [undefined, 1] };
    expect(canonicalJson(value)).toBe('{"b":[null,1]}');
    expect(canonicalJson(value)).toBe(JSON.stringify(value));
  });

  it('writes a value with toJSON as JSON.stringify does', () => {
    const value = { d: new Date(0), list: [new Date(1000)] };
    expect(canonicalJson(value)).toBe('{"d":"1970-01-01T00:00:00.000Z","list":["1970-01-01T00:00:01.000Z"]}');
    expect(canonicalJson(value)).toBe(JSON.stringify(value));
  });

  it('leaves out function and symbol properties and writes them as null in arrays, as JSON.stringify', () => {
    const value = { f: () => 1, s: Symbol('s'), a: [() => 1, Symbol('s')] };
    expect(canonicalJson(value)).toBe('{"a":[null,null]}');
    expect(canonicalJson(value)).toBe(JSON.stringify(value));
  });

  it.each([
    ['a Map', new Map([['a', 1]])],
    ['a Set', new Set([1])],
    ['a class instance', new (class Point { x = 1; })()],
  ])('throws for %s, so that different values cannot get the same key', (_name, item) => {
    expect(() => canonicalJson({ item })).toThrow(TypeError);
  });

  it.each([
    ['undefined', undefined],
    ['a function', () => 1],
    ['a symbol', Symbol('s')],
    ['a BigInt', 1n],
  ])('throws for %s, which has no JSON text', (_name, value) => {
    expect(() => canonicalJson(value)).toThrow(TypeError);
  });
});
