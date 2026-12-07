// The quota port of the provider SDK (card 2.7, ADR-0011 decision 4) [PROPOSED, ADR-0018]. The
// server implements it for each `(provider, connection)` with the `quota` of the manifest and a
// persisted monthly counter. The SDK `http` takes one unit before each HTTP request, so the
// retries and a fetch with more than one request also count.

/** The answer of `take()`: a unit, or no unit and (if known) the time until the next unit. */
export type QuotaDecision = { readonly ok: true } | { readonly ok: false; readonly retryAfterMs: number | undefined };

/** The quota of one `(provider, connection)`. */
export type QuotaGate = {
  /**
   * Takes one unit of the quota for one HTTP request. When it resolves `{ ok: true }`, the unit
   * is counted (and, for a monthly quota, saved): the request can start. It never takes more
   * units than the quota.
   */
  take(): Promise<QuotaDecision>;
  /**
   * The service answered 429 with a wait (`Retry-After`): `take()` refuses for `ms` from now,
   * also for the other keys of the same `(provider, connection)`.
   */
  blockFor(ms: number): void;
};

/** A gate with no limit: each `take()` gives a unit. The default of `runProvider`. */
export const unlimitedQuota: QuotaGate = {
  take: () => Promise.resolve({ ok: true }),
  blockFor: () => {},
};
