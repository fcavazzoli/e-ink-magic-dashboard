import { ProviderError } from './errors.js';

// The `http` that a provider receives (ADR-0011). The SDK defines the contract; card 1.17
// implements the `HttpClient` with the allowlist of the manifest hosts, the size limits and
// the credential. The tsconfig of the sdk has no DOM or Node types, so the abort signal is a
// structural type: the real `AbortSignal` of Node and of the browser matches it.

export type AbortSignalLike = {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
};

export type HttpRequest = {
  method?: 'GET' | 'POST';
  /** Added to the query string of the URL. */
  query?: Readonly<Record<string, string | number | boolean>>;
  headers?: Readonly<Record<string, string>>;
  body?: string;
};

export type HttpResponse = {
  readonly status: number;
  /** Header names in lowercase. */
  readonly headers: Readonly<Record<string, string>>;
  text(): Promise<string>;
  json(): Promise<unknown>;
  /** The raw bytes of the body, for example an image (card 1.20) [PROPOSED, ADR-0018]. */
  bytes(): Promise<Uint8Array>;
};

/**
 * The client that the composition root injects (card 1.17). It requests an absolute `https:`
 * URL and resolves with the response for any status. A network failure throws a
 * `ProviderError` with the code `network`; an abort through `signal` rejects. The SDK also
 * maps any other rejection (for example the `TypeError` of `fetch`) to `network`.
 */
export type HttpClient = {
  request(url: string, init: HttpRequest & { signal: AbortSignalLike }): Promise<HttpResponse>;
};

/**
 * What the provider receives. It resolves only with a 2xx response. Any other status throws a
 * `ProviderError`: the one of the provider `mapError`, else `ProviderError.fromStatus`.
 */
export type Http = {
  get(url: string, init?: Omit<HttpRequest, 'method' | 'body'>): Promise<HttpResponse>;
  request(url: string, init?: HttpRequest): Promise<HttpResponse>;
};

export type MapError = (response: HttpResponse) => ProviderError | undefined;

/** The `Http` of one request of the runner: the signal of the runner and the error mapping. */
export const providerHttp = (client: HttpClient, signal: AbortSignalLike, mapError: MapError | undefined): Http => {
  const request = async (url: string, init: HttpRequest = {}): Promise<HttpResponse> => {
    const response = await client.request(url, { ...init, signal }).catch((error: unknown) => {
      // An abort keeps its reason (the runner timeout); a `ProviderError` keeps its code. Any
      // other rejection of the transport is a network failure, whatever the client throws.
      if (signal.aborted || error instanceof ProviderError) throw error;
      throw new ProviderError('network', 'The request failed before a response.', { cause: error });
    });
    if (response.status >= 200 && response.status <= 299) return response;
    throw mapError?.(response) ?? ProviderError.fromStatus(response.status);
  };
  return { request, get: (url, init = {}) => request(url, { ...init, method: 'GET' }) };
};

