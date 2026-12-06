import type { Clock } from '@magicdashboard/types';

/** Requests for each IP address in one window [PROPOSED, ADR-0018, card 1.25]. */
export const API_RATE_LIMIT = 60;
/** The window of the rate limit: one minute of monotonic time [PROPOSED, ADR-0018]. */
export const API_RATE_WINDOW_MS = 60_000;
/** The most IP addresses that the limiter keeps; when it has more, it removes the ended windows. */
export const API_RATE_MAX_CLIENTS = 10_000;

export type RateDecision = { readonly allowed: true } | { readonly allowed: false; readonly retryAfterMs: number };

export type RateLimiter = { take(ip: string): RateDecision };

/**
 * A fixed-window rate limit for each IP address, on `clock.monotonicNow()` (AGENTS.md rule 13:
 * the Pi has no hardware clock, and the fake clock drives it in the tests). Each request counts,
 * also a request that a later check rejects. A full table removes the windows that ended; if all
 * the windows are still open, the oldest window goes, so the memory stays limited.
 */
export function createRateLimiter(options: { clock: Pick<Clock, 'monotonicNow'>; limit?: number; windowMs?: number; maxClients?: number }): RateLimiter {
  const limit = options.limit ?? API_RATE_LIMIT;
  const windowMs = options.windowMs ?? API_RATE_WINDOW_MS;
  const maxClients = options.maxClients ?? API_RATE_MAX_CLIENTS;
  const windows = new Map<string, { start: number; count: number }>();

  const prune = (now: number) => {
    for (const [ip, window] of windows) if (now - window.start >= windowMs) windows.delete(ip);
    // A Map keeps the order of insertion: the first entry is the oldest window.
    while (windows.size >= maxClients) {
      const oldest = windows.keys().next();
      if (oldest.done === true) break;
      windows.delete(oldest.value);
    }
  };

  return {
    take(ip) {
      const now = options.clock.monotonicNow();
      let window = windows.get(ip);
      if (window === undefined || now - window.start >= windowMs) {
        windows.delete(ip);
        if (windows.size >= maxClients) prune(now);
        window = { start: now, count: 0 };
        windows.set(ip, window);
      }
      window.count += 1;
      if (window.count <= limit) return { allowed: true };
      return { allowed: false, retryAfterMs: window.start + windowMs - now };
    },
  };
}
