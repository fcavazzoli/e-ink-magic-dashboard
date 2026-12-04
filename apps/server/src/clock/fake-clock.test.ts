import { describe, expect, it } from 'vitest';
import { createFakeClock } from './fake-clock.js';

describe('fake clock', () => {
  it('moves the monotonic time and does not move the wall-clock time', () => {
    const clock = createFakeClock({ monotonicMs: 5_000, wall: '2026-12-04T10:00:00.000Z' });

    clock.advanceMonotonic(180_000);

    expect(clock.monotonicNow()).toBe(185_000);
    expect(clock.wallNow().toISOString()).toBe('2026-12-04T10:00:00.000Z');
  });

  it('moves the wall-clock time (also backwards) and does not move the monotonic time', () => {
    const clock = createFakeClock({ monotonicMs: 5_000, wall: '2026-12-04T10:00:00.000Z' });

    clock.setWall('2028-12-04T10:00:00.000Z');
    expect(clock.wallNow().toISOString()).toBe('2028-12-04T10:00:00.000Z');
    clock.advanceWall(-3 * 365 * 24 * 3_600_000);
    expect(clock.wallNow().toISOString()).toBe('2025-12-05T10:00:00.000Z');

    expect(clock.monotonicNow()).toBe(5_000);
  });

  it('never moves the monotonic time backwards', () => {
    const clock = createFakeClock();
    expect(() => clock.advanceMonotonic(-1)).toThrow(RangeError);
    expect(clock.monotonicNow()).toBe(0);
  });

  it.each([-5, Number.NaN, Number.POSITIVE_INFINITY])('rejects the start monotonic time %s', (monotonicMs) => {
    expect(() => createFakeClock({ monotonicMs })).toThrow(RangeError);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])('rejects a monotonic step of %s and keeps the time', (ms) => {
    const clock = createFakeClock({ monotonicMs: 5_000 });
    expect(() => clock.advanceMonotonic(ms)).toThrow(RangeError);
    expect(clock.monotonicNow()).toBe(5_000);
  });

  it.each([1e16, Number.NaN, 'not a date'])('rejects the wall-clock time %s, which gives an Invalid Date', (wall) => {
    expect(() => createFakeClock({ wall })).toThrow(RangeError);
    expect(() => createFakeClock().setWall(wall)).toThrow(RangeError);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 1e16])('rejects a wall-clock step of %s and keeps the time', (ms) => {
    const clock = createFakeClock({ wall: '2026-12-04T10:00:00.000Z' });
    expect(() => clock.advanceWall(ms)).toThrow(RangeError);
    expect(clock.wallNow().toISOString()).toBe('2026-12-04T10:00:00.000Z');
  });

  it('a change to a returned Date does not change the clock', () => {
    const clock = createFakeClock({ wall: '2026-12-04T10:00:00.000Z' });
    clock.wallNow().setUTCFullYear(1999);
    expect(clock.wallNow().toISOString()).toBe('2026-12-04T10:00:00.000Z');
  });

  it('isWallTimeSynced() follows the TimeSync port at each call', () => {
    let synced = false;
    const clock = createFakeClock({ timeSync: { isSynced: () => synced } });
    expect(clock.isWallTimeSynced()).toBe(false);
    synced = true;
    expect(clock.isWallTimeSynced()).toBe(true);
  });

  it('a new boot starts the monotonic time again at 0', () => {
    const clock = createFakeClock({ monotonicMs: 900_000, bootId: 'boot-a' });
    clock.reboot('boot-b');
    expect(clock.monotonicNow()).toBe(0);
  });
});
