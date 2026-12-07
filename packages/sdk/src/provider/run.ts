import type { IBackoff } from 'cockatiel';
import type { z } from 'zod';
import type { Capability } from '@magicdashboard/capabilities';
import type { SlotError } from '@magicdashboard/types';
import type { AnyProvider, FetchHandler } from './define.js';
import { ProviderError, slotError, toSlotError } from './errors.js';
import { providerHttp, QuotaRefusedError, type AbortSignalLike, type HttpClient } from './http.js';
import { unlimitedQuota, type QuotaGate } from './quota.js';
import { backoffOf, isRetryable, PROVIDER_RETRIES, PROVIDER_RETRY_AFTER_CAP_MS, PROVIDER_RETRY_AFTER_MARGIN_MS, type RetryOptions } from './retry.js';
import { wait, type Timers } from './timers.js';

/** A request that takes more than 10 s fails with `timeout`. With retries, the limit is for each attempt [PROPOSED, ADR-0018]. */
export const PROVIDER_TIMEOUT_MS = 10_000;

/**
 * The result of the runner. A failure can carry `retryAfterMs`: the service (`Retry-After` of a
 * 429) or the quota asks for that wait before the next request of the `(provider, connection)`.
 */
export type ProviderResult<T> = { ok: true; data: T } | { ok: false; error: SlotError; retryAfterMs?: number };

export type RunProviderOptions = {
  /** The query of the binding; the runner applies the defaults of the capability query schema. */
  query: unknown;
  /** The configuration of the provider (or of its connection); the runner validates it with `configSchema`. */
  config: unknown;
  http: HttpClient;
  timers: Timers;
  /** Default: `PROVIDER_TIMEOUT_MS`, for each attempt. */
  timeoutMs?: number;
  /**
   * The retries (card 2.7). Default: none, one attempt (the provider kit, `pnpm record` and
   * `pnpm render` request one time). The scheduler of the server gives them.
   */
  retry?: RetryOptions;
  /** The quota of the `(provider, connection)`. Default: no limit. */
  quota?: QuotaGate;
  /**
   * Stops the run (the scheduler aborts it at `stop()`): the attempt in flight aborts, a backoff
   * wait ends, and no new attempt starts. The result is the failure of the last attempt, or
   * `unknown` [PROPOSED, ADR-0018].
   */
  signal?: AbortSignalLike;
};

type AbortControllerLike = { readonly signal: AbortSignalLike; abort(reason?: unknown): void };
const newAbortController = (): AbortControllerLike =>
  new (globalThis as unknown as { AbortController: new () => AbortControllerLike }).AbortController();

/** The result of one attempt: the data, or the failure with the thrown value (to decide on a retry). */
type Attempt<T> = { ok: true; data: T } | { ok: false; failure: unknown };

type Failure = Extract<ProviderResult<never>, { ok: false }>;

/** One attempt with its own abort controller and timeout. */
const attemptOnce = async <D extends z.ZodType>(
  handler: FetchHandler,
  context: { query: Record<string, unknown>; config: Record<string, unknown> },
  provider: AnyProvider,
  capability: Capability<z.ZodObject, D>,
  options: RunProviderOptions,
): Promise<Attempt<z.output<D>>> => {
  const controller = newAbortController();
  let cancelTimer = () => {};
  const timedOut = new Promise<Attempt<never>>((resolve) => {
    cancelTimer = options.timers.after(options.timeoutMs ?? PROVIDER_TIMEOUT_MS, () => {
      const error = new ProviderError('timeout', 'timeout');
      controller.abort(error);
      resolve({ ok: false, failure: error });
    });
  });

  // The signal of the run aborts the attempt too.
  const outer = options.signal;
  let removeStop = () => {};
  const stopped = new Promise<Attempt<never>>((resolve) => {
    if (outer === undefined) return;
    const onStop = () => {
      const error = new ProviderError('unknown', 'stopped');
      controller.abort(error);
      resolve({ ok: false, failure: error });
    };
    if (outer.aborted) onStop();
    else {
      outer.addEventListener('abort', onStop, { once: true });
      removeStop = () => outer.removeEventListener('abort', onStop);
    }
  });

  const fetched = (async (): Promise<Attempt<z.output<D>>> => {
    try {
      const raw = await handler({
        query: context.query,
        config: context.config,
        http: providerHttp(options.http, controller.signal, provider.mapError, options.quota ?? unlimitedQuota),
        signal: controller.signal,
      });
      const data = capability.data.safeParse(raw);
      return data.success ? { ok: true, data: data.data } : { ok: false, failure: new ProviderError('schema', 'schema') };
    } catch (error) {
      return { ok: false, failure: error };
    }
  })();

  try {
    return await Promise.race([fetched, timedOut, stopped]);
  } finally {
    cancelTimer();
    removeStop();
  }
};

const neverAborted: AbortSignalLike = { aborted: false, reason: undefined, addEventListener: () => {}, removeEventListener: () => {} };

/**
 * The fetch skeleton of the SDK (ADR-0011, decision 4, Template Method): query and
 * configuration → fetch of the provider with the `http` (quota, then the request) → validation
 * of the data against the capability schema → retries → `SlotError`. It never throws: each
 * failure is a `SlotError`.
 *
 * - a `ProviderError` keeps its code (401/403 → `auth`, 429 → `rate_limited`, 5xx →
 *   `upstream`, network → `network`); any other thrown value → `unknown`;
 * - no answer in `timeoutMs` → `timeout`, and the signal of the attempt aborts;
 * - data outside the schema → `schema`, and no data;
 * - a query or a configuration that does not validate, or a capability that the provider does
 *   not provide → `unknown`, and the provider is not called.
 *
 * With `retry` (card 2.7): a `network`, `timeout`, `upstream` or `rate_limited` failure is tried
 * again, at most `retries` times, after an exponential backoff on the injected timers. A 429 with
 * a wait (`Retry-After`) blocks the quota gate for that wait, and the retry waits at least that
 * long; a wait longer than `retryAfterCapMs` gives the result at once, with `retryAfterMs`. An
 * `auth`, `schema` or `unknown` failure, and a quota with no unit, are not retried.
 */
export const runProvider = async <D extends z.ZodType>(
  provider: AnyProvider,
  capability: Capability<z.ZodObject, D>,
  options: RunProviderOptions,
): Promise<ProviderResult<z.output<D>>> => {
  const handler = provider.manifest.provides.some((cap) => cap.id === capability.id)
    ? provider.fetch[capability.id]
    : undefined;
  const query = capability.query.safeParse(options.query);
  const config = provider.manifest.configSchema.safeParse(options.config);
  if (handler === undefined || !query.success || !config.success) return { ok: false, error: slotError('unknown') };

  const context = { query: query.data as Record<string, unknown>, config: config.data as Record<string, unknown> };
  const retries = options.retry === undefined ? 0 : Math.max(0, options.retry.retries ?? PROVIDER_RETRIES);
  const retryAfterCapMs = options.retry?.retryAfterCapMs ?? PROVIDER_RETRY_AFTER_CAP_MS;
  let backoff: IBackoff<unknown> | undefined;
  const signal = options.signal ?? neverAborted;
  /** The failure of the previous attempt: the result when the run stops before the next attempt ends. */
  let previous: Failure | undefined;

  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) return previous ?? { ok: false, error: slotError('unknown') };
    const result = await attemptOnce(handler, context, provider, capability, options);
    if (result.ok) return result;
    const { failure } = result;
    const error = toSlotError(failure);
    const retryAfterMs = failure instanceof ProviderError ? failure.retryAfterMs : undefined;
    const failed: Failure = retryAfterMs === undefined ? { ok: false, error } : { ok: false, error, retryAfterMs };
    if (signal.aborted) return previous ?? failed;
    if (failure instanceof QuotaRefusedError) {
      // A retry that the quota refuses keeps the real failure of the previous attempt, with the wait of the quota.
      if (previous === undefined) return failed;
      return retryAfterMs === undefined ? previous : { ...previous, retryAfterMs: Math.max(previous.retryAfterMs ?? 0, retryAfterMs) };
    }
    if (error.code === 'rate_limited' && retryAfterMs !== undefined) options.quota?.blockFor(retryAfterMs);
    if (options.retry === undefined || attempt >= retries || !isRetryable(error.code)) return failed;
    if (retryAfterMs !== undefined && retryAfterMs > retryAfterCapMs) return failed;
    previous = failed;
    backoff = backoff === undefined ? backoffOf(options.retry) : backoff.next(undefined);
    // A small margin after `Retry-After`: a real timer can fire a little before the monotonic
    // time reaches the end of the block of the quota gate.
    const waitMs = Math.max(backoff.duration, retryAfterMs === undefined ? 0 : retryAfterMs + PROVIDER_RETRY_AFTER_MARGIN_MS);
    try {
      await wait(options.timers, waitMs, signal);
    } catch {
      return failed;
    }
  }
};
