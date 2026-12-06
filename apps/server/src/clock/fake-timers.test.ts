import { describe, expect, it } from 'vitest';

import { createFakeClock } from './fake-clock.js';
import { createFakeTimers } from './fake-timers.js';

describe('fake timers', () => {
  it('a callback that moves the time past the end of the outer advance does not make the time go back', () => {
    const clock = createFakeClock();
    const timers = createFakeTimers(clock);
    const calls: number[] = [];
    timers.after(100, () => {
      calls.push(clock.monotonicNow());
      timers.advance(1_000);
    });

    expect(() => timers.advance(500)).not.toThrow();
    expect(calls).toEqual([100]);
    expect(clock.monotonicNow()).toBe(1_100);
  });
});
