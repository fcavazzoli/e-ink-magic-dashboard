import { redactUrl } from './redact.js';

/**
 * The fields of an HTTP request that the serializer reads. A Fastify request (card 1.25) has
 * this shape; the serializer reads nothing else from it.
 */
export type RequestLike = {
  id?: string | number;
  method?: string;
  url?: string;
  headers?: Readonly<Record<string, string | readonly string[] | undefined>>;
  ip?: string;
  /** A request that pino or another serializer already made into a plain object. */
  remoteAddress?: string;
  socket?: { remoteAddress?: string | undefined } | undefined;
  /** Never logged. */
  body?: unknown;
};

export type SerializedRequest = {
  id?: string | number;
  method?: string;
  url?: string;
  remoteAddress?: string;
  headers?: Record<string, string>;
};

/** The only headers that go into a log line. All the other headers (`Authorization`, `Cookie`, ...) never do. */
const loggedHeaders = ['host', 'origin', 'content-type', 'content-length', 'user-agent'] as const;

const originOf = (value: string) => {
  try {
    const { origin } = new URL(value);
    return origin === 'null' ? redactUrl(value) : origin;
  } catch {
    return redactUrl(value);
  }
};

/**
 * Serializer of an HTTP request for the logger [PROPOSED, ADR-0018, card 1.16]: an allowlist.
 * The body is never logged, for all routes: so a request to `/api/connections*` or
 * `/api/network/*` (Wi-Fi PSK, tokens) is logged without a body, and no route list can be
 * incomplete. The URL keeps the path and the names of the query parameters, without their
 * values. Card 1.25 gives it to Fastify; `createLogger` already uses it for the `req` field.
 */
export function serializeRequest(request: RequestLike): SerializedRequest {
  const out: SerializedRequest = {};
  if (request.id !== undefined) out.id = request.id;
  if (typeof request.method === 'string') out.method = request.method;
  if (typeof request.url === 'string') out.url = redactUrl(request.url);
  const remoteAddress = request.ip ?? request.remoteAddress ?? request.socket?.remoteAddress;
  if (typeof remoteAddress === 'string') out.remoteAddress = remoteAddress;

  const headers: Record<string, string> = {};
  for (const name of loggedHeaders) {
    const value = request.headers?.[name];
    if (typeof value === 'string') {
      // `Origin` and `Host` can carry userinfo (`https://u:p@host`): only the origin or the host stays.
      headers[name] = name === 'origin' ? originOf(value) : name === 'host' ? value.replace(/^[^@]*@/, '') : value;
    }
  }
  if (Object.keys(headers).length > 0) out.headers = headers;
  return out;
}
