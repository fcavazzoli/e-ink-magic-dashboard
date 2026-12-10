import { describe, expect, it } from 'vitest';

import { movedBy } from './define.js';

// ADR-0031 [PROPOSED]: the `significant` helper of the price widgets.

describe('movedBy', () => {
  const price = (value: unknown) => (value as { price?: number }).price;
  const onePercent = movedBy(0.01, price);

  it('is true for a move of the ratio or more, up or down', () => {
    expect(onePercent('quote', { price: 100 }, { price: 101 })).toBe(true);
    expect(onePercent('quote', { price: 100 }, { price: 99 })).toBe(true);
    expect(onePercent('quote', { price: -50 }, { price: -50.5 })).toBe(true);
  });

  it('is false for a smaller move', () => {
    expect(onePercent('quote', { price: 100 }, { price: 100.99 })).toBe(false);
    expect(onePercent('quote', { price: 100 }, { price: 100 })).toBe(false);
  });

  it('counts a missing number and a move from zero as a change', () => {
    expect(onePercent('quote', {}, { price: 1 })).toBe(true);
    expect(onePercent('quote', { price: 0 }, { price: 0.0001 })).toBe(true);
    expect(onePercent('quote', { price: 0 }, { price: 0 })).toBe(false);
  });
});
