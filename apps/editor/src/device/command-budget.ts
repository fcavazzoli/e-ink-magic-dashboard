import type { StreamTimers } from '../api/event-stream';

/**
 * The most device commands that the editor sends in one window [PROPOSED, ADR-0018, row "Editor
 * device controls"]. Each command costs about 5 to 6 API requests: the `POST /api/commands`, and
 * the requests of the overview that the SSE messages cause (`dashboard.activated` → the dashboards
 * and the display state, then `refresh.requested`, `refresh.scheduled` and `refresh.completed` →
 * the display state). 8 commands use about 48 of the 60 requests in one minute of the API rate
 * limit, and leave the rest for the other requests of the editor.
 */
export const COMMANDS_PER_WINDOW = 8;
/** The window of the budget: the same length as the window of the API rate limit. */
export const COMMAND_WINDOW_MS = 60_000;

export type CommandBudget = {
  /** `true` while the editor can send one more command. */
  available(): boolean;
  /** Counts one command; it stops to count after one window. `false` (and no count) when no command is left. */
  take(): boolean;
  subscribe(listener: () => void): () => void;
};

/**
 * A sliding window of the commands that the editor sent (card 1.34): each command counts for one
 * window after it was sent. It uses only timers, so it does not read the time of the machine
 * (AGENTS.md rule 13).
 */
export function createCommandBudget(options: { timers: StreamTimers; limit?: number; windowMs?: number }): CommandBudget {
  const limit = options.limit ?? COMMANDS_PER_WINDOW;
  const windowMs = options.windowMs ?? COMMAND_WINDOW_MS;
  const listeners = new Set<() => void>();
  let used = 0;
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    available: () => used < limit,
    take() {
      if (used >= limit) return false;
      used += 1;
      if (used === limit) notify();
      options.timers.setTimeout(() => {
        used -= 1;
        if (used === limit - 1) notify();
      }, windowMs);
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
