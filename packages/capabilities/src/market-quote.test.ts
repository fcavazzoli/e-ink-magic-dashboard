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

  it('accepts a 30d change and a history, and stays valid without them (an addition)', () => {
    expect(rejectedPaths(marketQuote.examples.full)).toEqual([]);
    expect(rejectedPaths({ ...marketQuote.examples.minimal, change: { '30d': 12.4 } })).toEqual([]);
  });

  it('rejects a history with fewer than 2 prices or a price that is not positive', () => {
    expect(rejectedPaths({ ...marketQuote.examples.minimal, history: { '7d': [97_250.5] } })).toEqual(['history.7d']);
    expect(rejectedPaths({ ...marketQuote.examples.minimal, history: { '24h': [1, 0] } })).toEqual(['history.24h.1']);
  });
});
