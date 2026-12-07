import { ExponentialBackoff, noJitterGenerator, type IBackoff } from 'cockatiel';
import type { SlotErrorCode } from '@magicdashboard/types';

// The retries of the SDK runner (card 2.7, ADR-0011 decision 4). The backoff comes from
// `cockatiel`; the runner waits through the injected `Timers` port, not through the
// `RetryPolicy` of cockatiel: that policy waits with the global `setTimeout`, so a test could not
// move the time by hand (AGENTS.md rule 13) [PROPOSED, ADR-0018].

/** The retries after the first attempt [PROPOSED, ADR-0018]. */
export const PROVIDER_RETRIES = 2;
/** The backoff before the first retry; it doubles for each retry [PROPOSED, ADR-0018]. */
export const PROVIDER_BACKOFF_INITIAL_MS = 1_000;
/** The longest backoff [PROPOSED, ADR-0018]. */
export const PROVIDER_BACKOFF_MAX_MS = 10_000;
/**
 * The longest `Retry-After` that the runner waits for before a retry. A longer wait is not
 * retried: the result is `rate_limited` with `retryAfterMs`, and the scheduler waits [PROPOSED, ADR-0018].
 */
export const PROVIDER_RETRY_AFTER_CAP_MS = 60_000;
/**
 * Added to a `Retry-After` wait before the retry: a real timer can fire a little before the
 * monotonic time reaches the end of the block of the quota gate [PROPOSED, ADR-0018].
 */
export const PROVIDER_RETRY_AFTER_MARGIN_MS = 1_000;

export type RetryOptions = {
  /** Default: `PROVIDER_RETRIES`. 0 = one attempt. */
  retries?: number;
  /** Default: `PROVIDER_BACKOFF_INITIAL_MS`. */
  initialDelayMs?: number;
  /** Default: `PROVIDER_BACKOFF_MAX_MS`. */
  maxDelayMs?: number;
  /** Default: `PROVIDER_RETRY_AFTER_CAP_MS`. */
  retryAfterCapMs?: number;
  /** A number in `[0, 1)` for the jitter of the backoff. The composition root gives `Math.random`; tests give a fixed source. */
  random: () => number;
};

/**
 * The codes that can pass with a new attempt: a network failure, a timeout, a 5xx and a 429.
 * Not `auth` (401/403), `schema` (the data does not change on a retry) and `unknown` (other 4xx,
 * a configuration that does not validate).
 */
export const isRetryable = (code: SlotErrorCode): boolean =>
  code === 'network' || code === 'timeout' || code === 'upstream' || code === 'rate_limited';

/**
 * The backoff delays: exponential from `initialDelayMs`, at most `maxDelayMs`, with a half
 * jitter (a delay `d` becomes a value in `[d/2, d)`) from `random`.
 */
export const backoffOf = (options: RetryOptions): IBackoff<unknown> =>
  new ExponentialBackoff<number>({
    initialDelay: options.initialDelayMs ?? PROVIDER_BACKOFF_INITIAL_MS,
    maxDelay: options.maxDelayMs ?? PROVIDER_BACKOFF_MAX_MS,
    exponent: 2,
    generator: (attempts, generatorOptions) => {
      const [delay, next] = noJitterGenerator(attempts, generatorOptions);
      return [Math.floor((delay + options.random() * delay) / 2), next];
    },
  }).next();

/**
 * The wait of a `Retry-After` header in ms, or `undefined`. The value is a number of seconds, or
 * an HTTP-date: the date is measured from the `Date` header of the same response, not from the
 * clock of the Pi (it can be not synced). A date with no `Date` header gives `undefined`.
 */
export const parseRetryAfter = (headers: Readonly<Record<string, string>>): number | undefined => {
  const value = headers['retry-after']?.trim();
  if (value === undefined || value === '') return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const until = Date.parse(value);
  const sent = headers.date === undefined ? Number.NaN : Date.parse(headers.date);
  if (Number.isNaN(until) || Number.isNaN(sent)) return undefined;
  return Math.max(0, until - sent);
};
