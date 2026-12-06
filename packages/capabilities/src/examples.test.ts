import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as capabilities from './index.js';

type AnyCapability = capabilities.Capability<z.ZodObject, z.ZodType>;

const isSchema = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && typeof (value as { safeParse?: unknown }).safeParse === 'function';

// A value with the full shape of a `Capability` (id, query, data and examples).
const isCapability = (value: unknown): value is AnyCapability => {
  if (typeof value !== 'object' || value === null) return false;
  const cap = value as Record<string, unknown>;
  const examples = cap['examples'] as Record<string, unknown> | undefined;
  return (
    typeof cap['id'] === 'string' &&
    isSchema(cap['query']) &&
    isSchema(cap['data']) &&
    typeof examples === 'object' &&
    examples !== null &&
    'full' in examples &&
    'minimal' in examples
  );
};

// Each capability that the package exports, so that a new capability is checked without a
// change to this test.
const allCapabilities = (Object.values(capabilities) as unknown[]).filter(isCapability);

describe('examples of each exported capability', () => {
  it('finds the exported capabilities', () => {
    expect(allCapabilities.map((cap) => cap.id)).toContain('market.quote');
  });

  it.each(allCapabilities.flatMap((cap) => (['full', 'minimal'] as const).map((name) => [cap.id, name, cap] as const)))(
    '%s: the %s example validates against the data schema',
    (_id, name, cap) => {
      expect(cap.data.safeParse(cap.examples[name]).error).toBeUndefined();
    },
  );
});

// Card 1.29: the editor binds a new slot to `mock:<capability>` with `examples.query`, or with
// `{}` when the capability has no example query. The server rejects a query that does not
// validate with no unknown key, so each capability must give a query that the server accepts.
describe('the example query of each exported capability', () => {
  it.each(allCapabilities.map((cap) => [cap.id, cap] as const))('%s: the query of a new slot validates with no unknown key', (_id, cap) => {
    const query = cap.examples.query ?? {};
    expect(cap.query.strict().safeParse(query).error).toBeUndefined();
  });

  it('market.quote gives an example query, because its query needs a symbol', () => {
    const { marketQuote } = capabilities;
    expect(marketQuote.query.safeParse({}).success).toBe(false);
    expect(marketQuote.query.parse(marketQuote.examples.query)).toEqual({ symbol: 'BTC', currency: 'USD' });
  });
});
