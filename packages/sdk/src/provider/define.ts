import type { z } from 'zod';
import type { AnyCapability, ProviderManifest } from '../manifest/manifest.js';
import type { AbortSignalLike, Http, MapError } from './http.js';

/** What a fetch function receives. `query` has the defaults of the capability query schema. */
export type FetchContext<Q, Cfg> = {
  query: Q;
  config: Cfg;
  http: Http;
  /** Aborts at the timeout of the runner. The SDK `http` already uses it. */
  signal: AbortSignalLike;
};

// Method syntax: a provider with a specific configuration type is assignable to `AnyProvider`.
type Bivariant<Args, R> = { fn(ctx: Args): R }['fn'];

/**
 * Requests and normalizes the data of one capability. It returns the data of the capability
 * (the runner validates it) or throws a `ProviderError`.
 */
export type FetchHandler<Cfg = Record<string, unknown>> = Bivariant<FetchContext<Record<string, unknown>, Cfg>, Promise<unknown>>;

export type ProviderDefinition<Cfg extends z.ZodObject> = {
  /** One function for each capability of `manifest.provides`, keyed by the capability id. */
  fetch: Readonly<Record<string, FetchHandler<z.output<Cfg>>>>;
  /** Maps a non-2xx response to an error; `undefined` → the mapping of the status. */
  mapError?: MapError;
  /** Checks the credential and the configuration with a small request. It throws a `ProviderError` on failure. */
  testConnection?: Bivariant<{ config: z.output<Cfg>; http: Http; signal: AbortSignalLike }, Promise<void>>;
};

export type Provider<Cfg extends z.ZodObject = z.ZodObject> = ProviderDefinition<Cfg> & {
  readonly manifest: ProviderManifest<Cfg>;
};

/** A provider of the registry, with its configuration type erased. */
export type AnyProvider = Provider<z.ZodObject>;

/**
 * Factory of a provider runtime (ADR-0011): server only. It throws a `RangeError` when the
 * module loads if a capability of `manifest.provides` has no fetch function, or if a fetch
 * function is for a capability that the manifest does not provide.
 */
export const defineProvider = <Cfg extends z.ZodObject>(
  manifest: ProviderManifest<Cfg>,
  definition: ProviderDefinition<Cfg>,
): Provider<Cfg> => {
  const provided = manifest.provides.map((cap) => cap.id as string);
  const handled = Object.keys(definition.fetch);
  const missing = provided.filter((id) => !handled.includes(id));
  const extra = handled.filter((id) => !provided.includes(id));
  if (missing.length > 0 || extra.length > 0) {
    throw new RangeError(
      `defineProvider(${manifest.id}): fetch must have one function for each capability of provides` +
        ` (missing: ${missing.join(', ') || 'none'}; not provided: ${extra.join(', ') || 'none'})`,
    );
  }
  return { ...definition, manifest };
};

/**
 * Types a fetch function with its capability: `query` is the query of the capability and the
 * return value is its data. The capability ids are not literal types, so a plain function in
 * `fetch` receives `Record<string, unknown>` and can return anything (the runner validates it).
 */
export const fetcher =
  <C extends AnyCapability, Cfg = Record<string, unknown>>(
    _capability: C,
    fn: (ctx: FetchContext<z.output<C['query']>, Cfg>) => Promise<z.input<C['data']>>,
  ): FetchHandler<Cfg> =>
  (ctx) =>
    fn(ctx as FetchContext<z.output<C['query']>, Cfg>);
