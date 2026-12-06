import type { ApiError } from './api-client';
import type { StreamTimers } from './event-stream';

/** The first wait before the editor requests data again while the server has `loading` [PROPOSED, ADR-0018, row "Editor data states"]. */
export const FIRST_RECHECK_MS = 5_000;
/** The longest wait: the wait doubles up to this value, so a key that stays `loading` (offline) costs at most one request each minute. */
export const MAX_RECHECK_MS = 60_000;

export type Recheck = {
  /** Tells whether the editor waits for the server now. Call it after each new answer. */
  update(waiting: boolean): void;
  stop(): void;
};

/**
 * Requests a resource again while the editor waits for a state that the server does not tell
 * with an event (card 1.33): one request after 5 s, then after a wait that doubles up to 60 s.
 * `update(false)` cancels the wait and starts again from 5 s.
 */
export function createRecheck(options: { timers: StreamTimers; request: () => void }): Recheck {
  let handle: unknown;
  let pending = false;
  let waitMs = FIRST_RECHECK_MS;
  const cancel = () => {
    if (pending) options.timers.clearTimeout(handle);
    pending = false;
  };
  return {
    update(waiting) {
      if (!waiting) {
        cancel();
        waitMs = FIRST_RECHECK_MS;
        return;
      }
      if (pending) return;
      pending = true;
      handle = options.timers.setTimeout(() => {
        pending = false;
        waitMs = Math.min(waitMs * 2, MAX_RECHECK_MS);
        options.request();
      }, waitMs);
    },
    stop: cancel,
  };
}

/**
 * `true` for an error that can go away without a change by the user: no response (status 0), the
 * rate limit (429) or an error of the server (5xx). A 404 or a 400 stays the same, so the editor
 * does not request again after it.
 */
export const isTransient = (error: Pick<ApiError, 'status'>): boolean => error.status === 0 || error.status === 429 || error.status >= 500;
