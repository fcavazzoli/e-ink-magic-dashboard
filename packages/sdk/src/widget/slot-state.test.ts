import { describe, expect, it } from 'vitest';
import { bindingSchema, type Ctx, type SlotError, type Snapshot } from '@magicdashboard/types';
import { toSlotState } from './index.js';

const binding = bindingSchema.parse({ providerId: 'coingecko', query: { symbol: 'BTC' } });
const ctxAt = (iso: string | null): Ctx => ({
  now: iso === null ? null : new Date(iso),
  locale: 'en-US',
  timeZone: 'UTC',
});
const failure: SlotError = { code: 'timeout', message: 'no answer in 10 s' };
const minute = 60_000;

const snapshot = (value: Snapshot['value'], lastError: SlotError | null = null): Snapshot =>
  ({ key: 'k', providerId: 'coingecko', capabilityId: 'market.quote', value, lastAttemptAt: null, lastError, seq: 1 }) as Snapshot;
const withValue = (fetchedAt: string, lastError: SlotError | null = null) =>
  snapshot({ data: { price: 1 }, dataHash: 'h', observedAt: '2026-01-01T11:58:00Z', fetchedAt }, lastError);

describe('toSlotState', () => {
  it('gives unbound for a null binding, also if a snapshot exists', () => {
    expect(toSlotState(withValue('2026-01-01T12:00:00Z'), null, 15 * minute, ctxAt('2026-01-01T12:00:00Z'))).toEqual({
      status: 'unbound',
    });
  });

  it('gives loading without a snapshot, and for a snapshot without value and without error', () => {
    const ctx = ctxAt('2026-01-01T12:00:00Z');
    expect(toSlotState(undefined, binding, 15 * minute, ctx)).toEqual({ status: 'loading' });
    expect(toSlotState(snapshot(null), binding, 15 * minute, ctx)).toEqual({ status: 'loading' });
  });

  it('gives error for a snapshot without value and with a last error', () => {
    expect(toSlotState(snapshot(null, failure), binding, 15 * minute, ctxAt('2026-01-01T12:00:00Z'))).toEqual({
      status: 'error',
      error: failure,
    });
  });

  it('gives ok with the data and observedAt of a recent value (age equal to maxAgeMs is still ok)', () => {
    const state = toSlotState(withValue('2026-01-01T11:45:00Z'), binding, 15 * minute, ctxAt('2026-01-01T12:00:00Z'));
    expect(state).toEqual({ status: 'ok', value: { price: 1 }, observedAt: '2026-01-01T11:58:00Z' });
  });

  it('gives stale without lastError when the age from fetchedAt is larger than maxAgeMs', () => {
    const state = toSlotState(withValue('2026-01-01T11:44:00Z'), binding, 15 * minute, ctxAt('2026-01-01T12:00:00Z'));
    expect(state).toEqual({ status: 'stale', value: { price: 1 }, observedAt: '2026-01-01T11:58:00Z' });
    expect('lastError' in state).toBe(false);
  });

  it('gives stale with lastError when the last request failed, also for a recent value', () => {
    const state = toSlotState(withValue('2026-01-01T11:59:00Z', failure), binding, 15 * minute, ctxAt('2026-01-01T12:00:00Z'));
    expect(state).toEqual({ status: 'stale', value: { price: 1 }, observedAt: '2026-01-01T11:58:00Z', lastError: failure });
  });

  it('gives two widgets with a different maxAgeMs one ok and one stale for the same snapshot', () => {
    const shared = withValue('2026-01-01T11:50:00Z');
    const ctx = ctxAt('2026-01-01T12:00:00Z');
    expect(toSlotState(shared, binding, 15 * minute, ctx).status).toBe('ok');
    expect(toSlotState(shared, binding, 5 * minute, ctx).status).toBe('stale');
  });

  it('gives stale for a value whose fetchedAt is not a valid date, so old data does not stay ok', () => {
    const ctx = ctxAt('2026-01-01T12:00:00Z');
    expect(toSlotState(withValue(''), binding, 15 * minute, ctx).status).toBe('stale');
    expect(toSlotState(withValue('not a date'), binding, 15 * minute, ctx).status).toBe('stale');
  });

  it('with ctx.now = null never gives stale because of time', () => {
    const old = withValue('2020-01-01T00:00:00Z');
    expect(toSlotState(old, binding, minute, ctxAt(null)).status).toBe('ok');
  });

  it('with ctx.now = null still gives stale when the last request failed', () => {
    const state = toSlotState(withValue('2020-01-01T00:00:00Z', failure), binding, minute, ctxAt(null));
    expect(state).toMatchObject({ status: 'stale', lastError: failure });
  });
});
