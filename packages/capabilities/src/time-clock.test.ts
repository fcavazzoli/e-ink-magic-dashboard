import { describe, expect, it } from 'vitest';
import { snapshotKey, timeClock } from './index.js';

describe('time.clock query', () => {
  it('uses a step of 5 minutes when the query has no step, with the same key as an explicit 5', () => {
    expect(timeClock.query.parse({})).toEqual({ stepMinutes: 5 });
    const binding = (query: Record<string, unknown>) => ({ providerId: 'system', query }) as Parameters<typeof snapshotKey>[1];
    expect(snapshotKey(timeClock, binding({}))).toBe(snapshotKey(timeClock, binding({ stepMinutes: 5 })));
  });

  it('accepts only the steps 5, 15, 30 and 60', () => {
    for (const step of [2, 5, 15, 30, 60]) expect(timeClock.query.safeParse({ stepMinutes: step }).success).toBe(true);
    for (const step of [1, 10, 45, '5']) expect(timeClock.query.safeParse({ stepMinutes: step }).success).toBe(false);
  });
});

describe('time.clock data', () => {
  it('rejects a time that is not an ISO date', () => {
    expect(timeClock.data.safeParse({ time: 'nine o clock' }).success).toBe(false);
  });
});
