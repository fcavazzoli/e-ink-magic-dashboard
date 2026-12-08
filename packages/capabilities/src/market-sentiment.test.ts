import { describe, expect, it } from 'vitest';
import { marketSentiment } from './index.js';

const rejectedPaths = (input: unknown) => {
  const result = marketSentiment.data.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
};

describe('market.sentiment data', () => {
  it('accepts the examples', () => {
    expect(rejectedPaths(marketSentiment.examples.full)).toEqual([]);
    expect(rejectedPaths(marketSentiment.examples.minimal)).toEqual([]);
  });

  it('rejects a value outside 0 to 100, or not a whole number, and names the field', () => {
    expect(rejectedPaths({ ...marketSentiment.examples.minimal, value: 101 })).toEqual(['value']);
    expect(rejectedPaths({ ...marketSentiment.examples.minimal, value: -1 })).toEqual(['value']);
    expect(rejectedPaths({ ...marketSentiment.examples.minimal, value: 28.5 })).toEqual(['value']);
  });

  it('rejects a band that is not one of the five bands (the text of a service is not a band)', () => {
    expect(rejectedPaths({ ...marketSentiment.examples.minimal, band: 'Extreme Fear' })).toEqual(['band']);
  });

  it('rejects data without the source: the widget must show it next to the value', () => {
    const withoutSource: Record<string, unknown> = { ...marketSentiment.examples.minimal };
    delete withoutSource['source'];
    expect(rejectedPaths(withoutSource)).toEqual(['source']);
    expect(rejectedPaths({ ...marketSentiment.examples.minimal, source: '' })).toEqual(['source']);
  });

  it('rejects a history of one day or with a value outside 0 to 100', () => {
    expect(rejectedPaths({ ...marketSentiment.examples.minimal, history: [28] })).toEqual(['history']);
    expect(rejectedPaths({ ...marketSentiment.examples.minimal, history: [28, 140] })).toEqual(['history.1']);
  });
});
