// The checks of each request before the body is read (card 1.25, architecture §7 "API while
// ADR-0006 is pending") [PROPOSED, ADR-0018]. They are pure functions of the headers, so the
// hooks of the app stay small and the rules have their own tests.

/** The methods that change data. Each one needs `Content-Type: application/json` (see `contentTypeAllowed`). */
export const MUTATION_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * The host name of a `Host` header, in lower case and without the port: `localhost:8080` →
 * `localhost`, `[::1]:8080` → `[::1]`. `undefined` for a header that is not one host.
 */
export const hostNameOf = (host: string | undefined): string | undefined => {
  if (host === undefined || host === '' || /[\s/@,?#]/.test(host)) return undefined;
  const value = host.toLowerCase();
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    if (end === -1) return undefined;
    const rest = value.slice(end + 1);
    return rest === '' || /^:\d{1,5}$/.test(rest) ? value.slice(0, end + 1) : undefined;
  }
  const [name, port, extra] = value.split(':');
  if (extra !== undefined || name === undefined || name === '' || (port !== undefined && !/^\d{1,5}$/.test(port))) return undefined;
  return name;
};

/** `true` if the host name of the `Host` header is one of `allowedHosts` (DNS rebinding). The port is not checked. */
export const hostAllowed = (host: string | undefined, allowedHosts: readonly string[]): boolean => {
  const name = hostNameOf(host);
  return name !== undefined && allowedHosts.some((allowed) => allowed.toLowerCase() === name);
};

/**
 * `true` if the request has no `Origin` header, or if the origin is `http:` or `https:` and its
 * host name is one of `allowedHosts`, on any port (so a Vite proxy of the editor, on a different
 * port of `localhost`, can forward requests; with no CORS headers, a page on another origin still
 * cannot read a response). `Origin: null` (a sandboxed frame, a
 * `file:` page) and each other origin are rejected. A request with no `Origin` is not a
 * cross-site request of a browser (curl, scripts): the browsers send `Origin` on each
 * cross-origin request and on each `POST`, `PUT`, `PATCH` and `DELETE` [PROPOSED, ADR-0018].
 */
export const originAllowed = (origin: string | undefined, allowedHosts: readonly string[]): boolean => {
  if (origin === undefined) return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username !== '' || url.password !== '' || url.pathname !== '/' || url.search !== '' || url.hash !== '') return false;
  return allowedHosts.some((allowed) => allowed.toLowerCase() === url.hostname);
};

/**
 * `true` if the media type of the `Content-Type` header is `application/json` (parameters such
 * as `charset` are permitted).
 */
export const isJson = (contentType: string | undefined): boolean =>
  contentType !== undefined && contentType.split(';')[0]?.trim().toLowerCase() === 'application/json';

/**
 * The content type rule of a mutation: `POST`, `PUT` and `PATCH` always need `application/json`
 * (also with an empty body); a `DELETE` needs it only when it has a body. Other methods have no
 * rule (they have no body route). So an HTML form (`text/plain`, `multipart/form-data`,
 * `application/x-www-form-urlencoded`) can never change data [PROPOSED, ADR-0018].
 */
export const contentTypeAllowed = (method: string, contentType: string | undefined, hasBody: boolean): boolean => {
  if (!MUTATION_METHODS.has(method)) return true;
  if (method === 'DELETE' && !hasBody) return true;
  return isJson(contentType);
};

/** `true` if the request has a body (`Content-Length` > 0 or `Transfer-Encoding`). */
export const hasBody = (headers: Readonly<Record<string, string | string[] | undefined>>): boolean => {
  const length = headers['content-length'];
  if (typeof length === 'string' && length.trim() !== '' && Number(length) > 0) return true;
  return headers['transfer-encoding'] !== undefined;
};
