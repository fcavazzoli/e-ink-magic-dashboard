import type { SlotState } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { decideRedraw, type ShownTile } from './redraw.js';

// ADR-0031 [PROPOSED]: which data a tile draws at a refresh.

const MIN = 60_000;
const ok = (price: number, observedAt = '2026-12-09T12:00:00Z'): SlotState<unknown> => ({ status: 'ok', value: { price }, observedAt });
// The rule of the price widgets: `movedBy(0.01, …)` of the SDK (core may not import it, ADR-0018).
const priceOf = (value: unknown) => (value as { price: number }).price;
const priceRule = { significant: (_slot: string, shown: unknown, next: unknown) => Math.abs(priceOf(next) - priceOf(shown)) >= Math.abs(priceOf(shown)) * 0.01 };
const shownOf = (slots: ShownTile['slots'], changedAtMono = 0): ShownTile => ({ signature: 's', slots, changedAtMono });

describe('decideRedraw', () => {
  it('keeps the shown price when the new price moved by less than 1 %', () => {
    const shown = shownOf({ quote: ok(100) });
    const decision = decideRedraw({ rule: priceRule, shown, signature: 's', next: { quote: ok(100.9, 'later') }, nowMono: 2 * MIN, release: false });
    expect(decision).toEqual({ kind: 'draw', slots: { quote: ok(100) } });
  });

  it('draws the new price when it moved by 1 % or more', () => {
    const next = { quote: ok(98.9) };
    const decision = decideRedraw({ rule: priceRule, shown: shownOf({ quote: ok(100) }), signature: 's', next, nowMono: 2 * MIN, release: false });
    expect(decision).toEqual({ kind: 'draw', slots: next });
  });

  it('compares with the shown price, so small moves add up to a change', () => {
    // 100 → 100.6 → 101.2: each step is 0.6 %, but the panel still shows 100.
    let shown = shownOf({ quote: ok(100) });
    const first = decideRedraw({ rule: priceRule, shown, signature: 's', next: { quote: ok(100.6) }, nowMono: 2 * MIN, release: false });
    expect(first).toEqual({ kind: 'draw', slots: { quote: ok(100) } });
    shown = shownOf(first.kind === 'draw' ? first.slots : {});
    const second = decideRedraw({ rule: priceRule, shown, signature: 's', next: { quote: ok(101.2) }, nowMono: 4 * MIN, release: false });
    expect(second).toEqual({ kind: 'draw', slots: { quote: ok(101.2) } });
  });

  it('changes only the rows of a list that moved (row-level redraw)', () => {
    const shown = shownOf({ quotes: [ok(100), ok(50), ok(10)] });
    const decision = decideRedraw({ rule: priceRule, shown, signature: 's', next: { quotes: [ok(100.5), ok(52), ok(10.01)] }, nowMono: 2 * MIN, release: false });
    expect(decision).toEqual({ kind: 'draw', slots: { quotes: [ok(100), ok(52), ok(10)] } });
  });

  it('holds the tile inside holdMs after its last change, and draws after it', () => {
    const rule = { holdMs: 30 * MIN };
    const shown = shownOf({ news: ok(1) }, 0);
    expect(decideRedraw({ rule, shown, signature: 's', next: { news: ok(2) }, nowMono: 29 * MIN, release: false })).toEqual({ kind: 'hold' });
    expect(decideRedraw({ rule, shown, signature: 's', next: { news: ok(2) }, nowMono: 30 * MIN, release: false })).toEqual({ kind: 'draw', slots: { news: ok(2) } });
  });

  it('draws a new state at once, also inside holdMs (the stale badge shows)', () => {
    const rule = { holdMs: 30 * MIN };
    const stale: SlotState<unknown> = { status: 'stale', value: { price: 1 }, observedAt: 'x' };
    const decision = decideRedraw({ rule, shown: shownOf({ news: ok(1) }), signature: 's', next: { news: stale }, nowMono: MIN, release: false });
    expect(decision).toEqual({ kind: 'draw', slots: { news: stale } });
  });

  it('draws all the new data for a forced refresh, a new instance or a tile that the panel does not show', () => {
    const next = { quote: ok(100.1) };
    const shown = shownOf({ quote: ok(100) });
    expect(decideRedraw({ rule: priceRule, shown, signature: 's', next, nowMono: MIN, release: true })).toEqual({ kind: 'draw', slots: next });
    expect(decideRedraw({ rule: priceRule, shown, signature: 'other', next, nowMono: MIN, release: false })).toEqual({ kind: 'draw', slots: next });
    expect(decideRedraw({ rule: priceRule, shown: undefined, signature: 's', next, nowMono: MIN, release: false })).toEqual({ kind: 'draw', slots: next });
  });

  it('without a rule, draws each change of the value but not a new observation time', () => {
    const shown = shownOf({ quote: ok(100) });
    expect(decideRedraw({ rule: undefined, shown, signature: 's', next: { quote: ok(100, 'later') }, nowMono: MIN, release: false })).toEqual({
      kind: 'draw',
      slots: { quote: ok(100) },
    });
    expect(decideRedraw({ rule: undefined, shown, signature: 's', next: { quote: ok(100.01) }, nowMono: MIN, release: false })).toEqual({
      kind: 'draw',
      slots: { quote: ok(100.01) },
    });
  });

  it('draws all new rows when the number of rows changes', () => {
    const next = { quotes: [ok(100), ok(50)] };
    const decision = decideRedraw({ rule: priceRule, shown: shownOf({ quotes: [ok(100)] }), signature: 's', next, nowMono: MIN, release: false });
    expect(decision).toEqual({ kind: 'draw', slots: next });
  });
});
