import { describe, expect, it } from 'vitest';
import { marketQuote } from './index.js';

const rejectedPaths = (input: unknown) => {
  const result = marketQuote.data.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
};

describe('market.quote data', () => {
  it('rejects data without price and names the field', () => {
    const withoutPrice: Record<string, unknown> = { ...marketQuote.examples.full };
    delete withoutPrice['price'];
    expect(rejectedPaths(withoutPrice)).toEqual(['price']);
  });

  it('rejects a price that is not a number and names the field', () => {
    expect(rejectedPaths({ ...marketQuote.examples.minimal, price: '97250.5' })).toEqual(['price']);
  });

  it('accepts a change with only some windows', () => {
    expect(rejectedPaths({ ...marketQuote.examples.minimal, change: { '24h': -1.85 } })).toEqual([]);
  });

  it('rejects an icon URL that is not https and names the field', () => {
    expect(rejectedPaths({ ...marketQuote.examples.minimal, icon: { url: 'http://example.com/btc.png' } })).toEqual([
      'icon.url',
    ]);
  });
});
