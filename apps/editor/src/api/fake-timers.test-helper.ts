import type { StreamTimers } from './event-stream';

// A helper of the unit tests only (no production module imports it).

/** Timers that run only when the test moves the time forward: no real wait. */
export const fakeTimers = (): StreamTimers & { advance(ms: number): void; pending(): number } => {
  let now = 0;
  let next = 0;
  const due = new Map<number, { at: number; callback: () => void }>();
  return {
    setTimeout: (callback: () => void, ms: number) => {
      next += 1;
      due.set(next, { at: now + ms, callback });
      return next;
    },
    clearTimeout: (handle: unknown) => void due.delete(handle as number),
    advance(ms: number) {
      now += ms;
      for (const [handle, entry] of [...due].sort((a, b) => a[1].at - b[1].at)) {
        if (entry.at > now) continue;
        due.delete(handle);
        entry.callback();
      }
    },
    pending: () => due.size,
  };
};
