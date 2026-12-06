import {
  request as plainRequest,
  type ClientRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type RequestOptions,
} from 'node:http';
import { request as tlsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { ProviderManifest } from '@magicdashboard/sdk/manifest';
import {
  ProviderError,
  type AbortSignalLike,
  type HttpClient,
  type HttpRequest,
  type HttpResponse,
  type Timers,
} from '@magicdashboard/sdk/provider';
import type { Logger } from '../logger/logger.js';
import { createAddressPolicy } from './address-policy.js';
import { HttpClientError, type HttpFailure } from './errors.js';
import type { ResolvedAddress, Resolver } from './resolver.js';

// The provider `http` with an allowlist (architecture §7, ADR-0011 "Restricted network", card
// 1.17). This module is internal: the server and `pnpm record` (card 1.36) use `createHttpClient`
// (http-client.ts), and only tests use `createLoopbackHttpClient` (loopback.ts).

/** A request with no complete response in 10 s fails with `timeout` [PROPOSED, ADR-0018]. */
export const HTTP_TIMEOUT_MS = 10_000;
/** A response body larger than 2 MB fails, also with no `Content-Length` [PROPOSED, ADR-0018]. */
export const HTTP_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
/** The fourth redirect fails [PROPOSED, ADR-0018]. */
export const HTTP_MAX_REDIRECTS = 3;

export type HttpClientOptions = {
  /** `hosts` is the allowlist; `auth` says where the credential goes; `id` is in the log lines. */
  manifest: Pick<ProviderManifest, 'id' | 'hosts' | 'auth'>;
  /**
   * The credential of the provider, if it has one. The vault and the connections are not built
   * (ADR-0006 is Pending, AGENTS.md rule 14): the composition root gives the value.
   */
  credential?: string | undefined;
  /** The DNS port. The client checks each address and connects only to one of them. */
  resolver: Resolver;
  /** The total deadline (`HTTP_TIMEOUT_MS`) waits through this port. */
  timers: Timers;
  logger: Pick<Logger, 'debug' | 'warn'>;
};

/** Internal. `loopback` is `true` only in `createLoopbackHttpClient` (tests and the recording tool). */
export type ClientMode = {
  /** Permits loopback addresses, `http:` URLs and any port. */
  readonly loopback: boolean;
};

const redirectStatuses = new Set([301, 302, 303, 307, 308]);

// Headers that only the client sets: a provider cannot change the target, the framing or the
// encoding of the request (the body limit counts the bytes of the real body).
const clientHeaders = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'accept-encoding', 'upgrade', 'te']);

// The headers that describe a body. They go away with the body when a redirect changes the
// method to `GET` (as in the Fetch standard).
const bodyHeaders = new Set(['content-type', 'content-encoding', 'content-language', 'content-location']);

const encodePair = (name: string, value: string): string => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;

const decodedName = (pair: string): string => {
  const raw = pair.split('=', 1)[0] ?? '';
  try {
    return decodeURIComponent(raw.replaceAll('+', ' '));
  } catch {
    return raw;
  }
};

/**
 * Adds query parameters to the raw query of `url`. The bytes that the provider wrote do not
 * change (`URLSearchParams` would encode all the query again: `%20` → `+`, `,` → `%2C`).
 * `replace`: the parameters with the same name as a new one are removed (the first one keeps its place).
 */
const withQuery = (url: URL, pairs: readonly (readonly [string, string])[], replace: boolean): URL => {
  if (pairs.length === 0) return url;
  const next = new URL(url);
  const existing = next.search === '' ? [] : next.search.slice(1).split('&');
  const encoded = new Map(pairs.map(([name, value]) => [name, encodePair(name, value)]));
  const pending = new Map(encoded);
  const kept: string[] = [];
  for (const pair of existing) {
    const name = decodedName(pair);
    if (!replace || !encoded.has(name)) {
      kept.push(pair);
    } else if (pending.has(name)) {
      kept.push(encoded.get(name) ?? '');
      pending.delete(name);
    }
  }
  if (!replace) kept.push(...pairs.map(([name, value]) => encodePair(name, value)));
  else kept.push(...pending.values());
  next.search = kept.join('&');
  return next;
};

const failureOf = (error: unknown): HttpFailure | 'aborted' => (error instanceof HttpClientError ? error.reason : 'aborted');

const systemCodeOf = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};

const toResponse = (status: number, raw: IncomingHttpHeaders, body: Buffer): HttpResponse => {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  const text = () => body.toString('utf8');
  return {
    status,
    headers,
    text: async () => text(),
    json: async () => {
      try {
        return JSON.parse(text()) as unknown;
      } catch {
        throw new ProviderError('schema', 'The response is not valid JSON.');
      }
    },
    bytes: async () => new Uint8Array(body),
  };
};

/** Reads all the body, or fails as soon as it is larger than the limit. */
const readBody = (response: IncomingMessage): Promise<Buffer> => {
  const declared = Number(response.headers['content-length']);
  if (Number.isFinite(declared) && declared > HTTP_MAX_RESPONSE_BYTES) {
    response.destroy();
    return Promise.reject(new HttpClientError('too_large'));
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    const finish = (action: () => void) => {
      if (done) return;
      done = true;
      action();
    };
    response.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > HTTP_MAX_RESPONSE_BYTES) {
        finish(() => reject(new HttpClientError('too_large')));
        response.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    response.on('end', () => finish(() => resolve(Buffer.concat(chunks, total))));
    response.on('error', (error) => finish(() => reject(new HttpClientError('connection', systemCodeOf(error)))));
    response.on('close', () => finish(() => reject(new HttpClientError('connection'))));
  });
};

export const makeHttpClient = (options: HttpClientOptions, mode: ClientMode): HttpClient => {
  const { manifest, credential, resolver, timers, logger } = options;
  const hosts = new Set(manifest.hosts);
  const policy = createAddressPolicy({ allowLoopback: mode.loopback });
  const auth = manifest.auth;
  const authHeader =
    auth.kind === 'bearer' ? 'authorization' : auth.kind === 'apiKey' && auth.in === 'header' ? auth.name.toLowerCase() : undefined;
  const hasCredential = credential !== undefined && credential.length > 0;
  // An auth header with the name of a header that only the client sets would replace the
  // target or the framing of the request with the credential.
  if (authHeader !== undefined && clientHeaders.has(authHeader)) {
    throw new RangeError(`provider "${manifest.id}": the auth header cannot be a header that the client sets`);
  }

  /** The scheme, the user info, the port and the host of each URL (the first one and each redirect). */
  const checkUrl = (url: URL): void => {
    const schemeOk = url.protocol === 'https:' || (mode.loopback && url.protocol === 'http:');
    if (!schemeOk || url.username !== '' || url.password !== '') throw new HttpClientError('url');
    // In production only the default port of HTTPS (the URL parser removes `:443`).
    if (!mode.loopback && url.port !== '') throw new HttpClientError('url');
    // An IP address is never a host: Node does not call `lookup` for it, so the address check
    // would not run. `defineProviderManifest` already rejects one in `hosts`; this does not trust it.
    if (isIP(url.hostname.replace(/^\[(.*)\]$/, '$1')) !== 0) throw new HttpClientError('host_not_allowed');
    if (!hosts.has(url.hostname)) throw new HttpClientError('host_not_allowed');
  };

  /** The custom lookup: it checks every address, and the socket connects to one of them. */
  const lookup: LookupFunction = (hostname, lookupOptions, callback) => {
    const { family } = lookupOptions;
    const wanted = family === 4 || family === 'IPv4' ? 4 : family === 6 || family === 'IPv6' ? 6 : 0;
    resolver(hostname)
      .catch((error: unknown) => {
        throw new HttpClientError('dns', systemCodeOf(error));
      })
      .then((resolved) => {
        if (resolved.length === 0) throw new HttpClientError('dns');
        if (resolved.some(({ address }) => policy.isBlocked(address))) throw new HttpClientError('blocked_address');
        const addresses: ResolvedAddress[] = resolved
          .map(({ address }) => ({ address, family: isIP(address) === 6 ? (6 as const) : (4 as const) }))
          .filter(({ family }) => wanted === 0 || family === wanted);
        const [first] = addresses;
        if (first === undefined) throw new HttpClientError('dns');
        if (lookupOptions.all === true) callback(null, addresses);
        else callback(null, first.address, first.family);
      })
      .catch((error: unknown) => callback(error as HttpClientError, ''));
  };

  return {
    request(rawUrl: string, init: HttpRequest & { signal: AbortSignalLike }): Promise<HttpResponse> {
      const { signal } = init;
      let method = init.method ?? 'GET';
      let body = init.body;
      let bodyDropped = false;
      let logTarget: { host: string; path: string } = { host: '', path: '' };
      let redirects = 0;
      let activeRequest: ClientRequest | undefined;
      let activeResponse: IncomingMessage | undefined;

      /** One request, with no redirect. The connection goes through `lookup`. */
      const send = (url: URL): Promise<IncomingMessage> => {
        const target =
          hasCredential && auth.kind === 'apiKey' && auth.in === 'query' ? withQuery(url, [[auth.name, credential]], true) : url;
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries(init.headers ?? {})) {
          const lower = name.toLowerCase();
          if (clientHeaders.has(lower) || lower === authHeader) continue;
          if (bodyDropped && bodyHeaders.has(lower)) continue;
          headers[lower] = value;
        }
        headers['accept-encoding'] = 'identity';
        if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body));
        // The auth goes last: the provider headers cannot replace it.
        if (hasCredential && auth.kind === 'bearer') headers['authorization'] = `Bearer ${credential}`;
        if (hasCredential && auth.kind === 'apiKey' && auth.in === 'header') headers[auth.name.toLowerCase()] = credential;
        headers['host'] = target.host;

        const requestOptions: RequestOptions & { servername?: string } = {
          protocol: target.protocol,
          hostname: target.hostname,
          path: `${target.pathname}${target.search}`,
          method,
          headers,
          // No pooled socket: each connection goes through the validating lookup.
          agent: false,
          lookup,
        };
        if (target.port !== '') requestOptions.port = Number(target.port);
        // SNI and the certificate check use the host name, not the IP of the lookup.
        if (target.protocol === 'https:') requestOptions.servername = target.hostname;

        return new Promise((resolve, reject) => {
          let req: ClientRequest;
          try {
            req = (target.protocol === 'https:' ? tlsRequest : plainRequest)(requestOptions);
          } catch (error) {
            // Never the Node error itself: its text can contain a header value.
            reject(new HttpClientError('request', systemCodeOf(error)));
            return;
          }
          activeRequest = req;
          req.on('response', (response) => {
            activeResponse = response;
            resolve(response);
          });
          req.on('error', (error) =>
            reject(error instanceof HttpClientError ? error : new HttpClientError('connection', systemCodeOf(error))),
          );
          req.end(body);
        });
      };

      const run = async (): Promise<HttpResponse> => {
        let url: URL;
        try {
          url = new URL(rawUrl);
        } catch {
          throw new HttpClientError('url');
        }
        logTarget = { host: url.hostname, path: url.pathname };
        checkUrl(url);
        url = withQuery(
          url,
          Object.entries(init.query ?? {}).map(([name, value]) => [name, String(value)] as const),
          false,
        );
        if (auth.kind !== 'none' && !auth.optional && !hasCredential) throw new HttpClientError('credential_missing');

        for (;;) {
          const response = await send(url);
          const status = response.statusCode ?? 0;
          const location = response.headers.location;
          if (!redirectStatuses.has(status) || location === undefined) {
            const buffer = await readBody(response);
            return toResponse(status, response.headers, buffer);
          }
          response.destroy();
          redirects += 1;
          if (redirects > HTTP_MAX_REDIRECTS) throw new HttpClientError('redirect_limit');
          let next: URL;
          try {
            next = new URL(location, url);
          } catch {
            throw new HttpClientError('redirect_host');
          }
          // Only to the same scheme, host and port. The credential goes only to that host.
          if (next.protocol !== url.protocol || next.hostname !== url.hostname || next.port !== url.port) {
            throw new HttpClientError('redirect_host');
          }
          checkUrl(next);
          if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
            method = 'GET';
            body = undefined;
            bodyDropped = true;
          }
          url = next;
          logTarget = { host: url.hostname, path: url.pathname };
        }
      };

      if (signal.aborted) return Promise.reject(signal.reason);

      return new Promise<HttpResponse>((resolve, reject) => {
        let settled = false;
        let cancelTimer = () => {};
        const settle = (action: () => void) => {
          if (settled) return;
          settled = true;
          cancelTimer();
          signal.removeEventListener('abort', onAbort);
          activeRequest?.destroy();
          activeResponse?.destroy();
          action();
        };
        const fail = (error: unknown) =>
          settle(() => {
            logger.warn(
              { provider: manifest.id, method, ...logTarget, redirects, reason: failureOf(error) },
              'provider http request failed',
            );
            reject(error);
          });
        const onAbort = () => fail(signal.reason);
        cancelTimer = timers.after(HTTP_TIMEOUT_MS, () => fail(new HttpClientError('timeout')));
        signal.addEventListener('abort', onAbort, { once: true });
        run().then(
          (response) =>
            settle(() => {
              logger.debug(
                { provider: manifest.id, method, ...logTarget, redirects, status: response.status },
                'provider http response',
              );
              resolve(response);
            }),
          fail,
        );
      });
    },
  };
};
