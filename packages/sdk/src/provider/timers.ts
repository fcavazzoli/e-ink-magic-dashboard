import type { AbortSignalLike } from './http.js';

/**
 * The timer port of the provider SDK [PROPOSED, ADR-0018]. The `Clock` of `types` reads the
 * time but has no timers; the runner timeout and the `:slow` mock wait through this port, so
 * a test moves the time by hand and never waits for real time.
 */
export type Timers = {
  /** Calls `callback` one time after `ms` milliseconds. The returned function cancels the call. */
  after(ms: number, callback: () => void): () => void;
};

type GlobalTimers = {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

/** The timers of the runtime (Node or the browser). Only the composition root makes it. */
export const systemTimers = (): Timers => {
  const host = globalThis as unknown as GlobalTimers;
  return {
    after(ms, callback) {
      const handle = host.setTimeout(callback, ms);
      return () => host.clearTimeout(handle);
    },
  };
};

/** Resolves after `ms`; rejects with the reason of `signal` if it aborts first (the timer stops). */
export const wait = (timers: Timers, ms: number, signal: AbortSignalLike): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      cancel();
      reject(signal.reason);
    };
    const cancel = timers.after(ms, () => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    });
    signal.addEventListener('abort', onAbort, { once: true });
  });
