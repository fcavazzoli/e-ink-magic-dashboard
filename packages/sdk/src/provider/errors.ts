import type { SlotError, SlotErrorCode } from '@magicdashboard/types';

/** The code of an HTTP error status (ADR-0011): 401/403 → auth, 429 → rate_limited, 5xx → upstream, the rest → unknown. */
export const codeForStatus = (status: number): SlotErrorCode => {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limited';
  if (status >= 500 && status <= 599) return 'upstream';
  return 'unknown';
};

export type ProviderErrorOptions = {
  /** The HTTP status of the response, if there is one. */
  status?: number;
  /** For `rate_limited`: the wait that the service asks for (`Retry-After`), in ms. */
  retryAfterMs?: number | undefined;
  cause?: unknown;
};

/**
 * A failure of a provider. A provider (or its `mapError`) throws it; the SDK `http` throws it
 * for an error status, a network failure and a timeout. The SDK runner gives the widget a
 * `SlotError` with the same `code`.
 */
export class ProviderError extends Error {
  override readonly name = 'ProviderError';
  readonly code: SlotErrorCode;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(code: SlotErrorCode, message: string, options: ProviderErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.status = options.status;
    // A wait that is not a finite number of 0 or more (for example `NaN` from an HTTP-date
    // `Retry-After`) is no wait: the scheduler then uses its own back-off.
    const wait = options.retryAfterMs;
    this.retryAfterMs = wait !== undefined && Number.isFinite(wait) && wait >= 0 ? wait : undefined;
  }

  /** The error of an HTTP error status, with the code of `codeForStatus`. */
  static fromStatus(status: number, options: Omit<ProviderErrorOptions, 'status'> = {}): ProviderError {
    return new ProviderError(codeForStatus(status), `HTTP ${status}`, { ...options, status });
  }
}

// Fixed texts: a `SlotError` never carries the text of a provider or of the service. That text
// can contain a URL with a credential (`apiKey({ in: 'query' })`, AGENTS.md rule 9).
const messages: Record<SlotErrorCode, string> = {
  auth: 'The service rejected the credential.',
  rate_limited: 'The service limited the requests.',
  timeout: 'The service did not answer in time.',
  network: 'The service could not be reached.',
  schema: 'The data of the service is not valid.',
  upstream: 'The service had an error.',
  not_supported: 'The service does not have this item, for example a pair that it does not trade.',
  no_recent_data: 'The service has no recent data for this item.',
  unknown: 'The request failed.',
};

/** A `SlotError` with the fixed text of `code` and, if known, the HTTP status. */
export const slotError = (code: SlotErrorCode, status?: number): SlotError => ({
  code,
  message: status === undefined ? messages[code] : `${messages[code]} (HTTP ${status})`,
});

/**
 * Any failure → `SlotError` (ADR-0011). A `ProviderError` keeps its code; anything else is
 * `unknown`. Only the code and the status go into the message.
 */
export const toSlotError = (error: unknown): SlotError =>
  error instanceof ProviderError ? slotError(error.code, error.status) : slotError('unknown');
