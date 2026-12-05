import type { z } from 'zod';
import type { Capability } from '@magicdashboard/capabilities';
import type { SlotError } from '@magicdashboard/types';
import type { AnyProvider } from './define.js';
import { ProviderError, slotError, toSlotError } from './errors.js';
import { providerHttp, type AbortSignalLike, type HttpClient } from './http.js';
import type { Timers } from './timers.js';

/** Phase 1: a request that takes more than 10 s fails with `timeout`, and there are no retries [PROPOSED, ADR-0018]. */
export const PROVIDER_TIMEOUT_MS = 10_000;

export type ProviderResult<T> = { ok: true; data: T } | { ok: false; error: SlotError };

export type RunProviderOptions = {
  /** The query of the binding; the runner applies the defaults of the capability query schema. */
  query: unknown;
  /** The configuration of the provider (or of its connection); the runner validates it with `configSchema`. */
  config: unknown;
  http: HttpClient;
  timers: Timers;
  /** Default: `PROVIDER_TIMEOUT_MS`. */
  timeoutMs?: number;
};

type AbortControllerLike = { readonly signal: AbortSignalLike; abort(reason?: unknown): void };
const newAbortController = (): AbortControllerLike =>
  new (globalThis as unknown as { AbortController: new () => AbortControllerLike }).AbortController();

/**
 * The fetch skeleton of the SDK (ADR-0011, decision 4, Template Method): query and
 * configuration → fetch of the provider with the `http` → validation of the data against the
 * capability schema → `SlotError`. It never throws: each failure is a `SlotError`.
 *
 * - a `ProviderError` keeps its code (401/403 → `auth`, 429 → `rate_limited`, 5xx →
 *   `upstream`, network → `network`); any other thrown value → `unknown`;
 * - no answer in `timeoutMs` → `timeout`, and the signal of the provider aborts;
 * - data outside the schema → `schema`, and no data;
 * - a query or a configuration that does not validate, or a capability that the provider does
 *   not provide → `unknown`, and the provider is not called.
 *
 * One attempt only: the scheduler requests the key again at its next interval.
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

  const controller = newAbortController();
  let cancelTimer = () => {};
  const timedOut = new Promise<ProviderResult<never>>((resolve) => {
    cancelTimer = options.timers.after(options.timeoutMs ?? PROVIDER_TIMEOUT_MS, () => {
      controller.abort(new ProviderError('timeout', 'timeout'));
      resolve({ ok: false, error: slotError('timeout') });
    });
  });

  const fetched = (async (): Promise<ProviderResult<z.output<D>>> => {
    try {
      const raw = await handler({
        query: query.data,
        config: config.data,
        http: providerHttp(options.http, controller.signal, provider.mapError),
        signal: controller.signal,
      });
      const data = capability.data.safeParse(raw);
      return data.success ? { ok: true, data: data.data } : { ok: false, error: slotError('schema') };
    } catch (error) {
      return { ok: false, error: toSlotError(error) };
    }
  })();

  try {
    return await Promise.race([fetched, timedOut]);
  } finally {
    cancelTimer();
  }
};
