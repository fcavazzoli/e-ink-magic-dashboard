import type { Timers } from '@magicdashboard/sdk/provider';
import type { FakeClock } from './fake-clock.js';

/**
 * `Timers` for tests, driven by the monotonic time of a `FakeClock`. A timer is due at
 * `monotonicNow() + ms` of the time when it was set. Nothing waits for real time.
 */
export type FakeTimers = Timers & {
  /**
   * Moves the monotonic time of the clock forward by `ms`, and calls each timer when the time
   * reaches its due time, in the order of the due times (then in the order in which they were
   * set). A timer that a callback sets runs in the same call if it is due before the end.
   */
  advance(ms: number): void;
  /** The number of timers that are set and not called or cancelled. */
  pending(): number;
};

type Entry = { due: number; order: number; callback: () => void };

export function createFakeTimers(clock: FakeClock): FakeTimers {
  const entries = new Set<Entry>();
  let order = 0;

  const nextDue = (until: number): Entry | undefined => {
    let next: Entry | undefined;
    for (const entry of entries) {
      if (entry.due > until) continue;
      if (next === undefined || entry.due < next.due || (entry.due === next.due && entry.order < next.order)) next = entry;
    }
    return next;
  };

  return {
    after(ms, callback) {
      if (!(Number.isFinite(ms) && ms >= 0)) throw new RangeError(`FakeTimers: invalid delay ${ms} ms`);
      const entry: Entry = { due: clock.monotonicNow() + ms, order: order++, callback };
      entries.add(entry);
      return () => void entries.delete(entry);
    },
    advance(ms) {
      if (!(Number.isFinite(ms) && ms >= 0)) throw new RangeError(`FakeTimers: the time cannot go back (${ms} ms)`);
      const end = clock.monotonicNow() + ms;
      for (let entry = nextDue(end); entry !== undefined; entry = nextDue(end)) {
        entries.delete(entry);
        clock.advanceMonotonic(Math.max(0, entry.due - clock.monotonicNow()));
        entry.callback();
      }
      // A callback can move the time past `end` (a nested `advance`): the time never goes back.
      clock.advanceMonotonic(Math.max(0, end - clock.monotonicNow()));
    },
    pending: () => entries.size,
  };
}
