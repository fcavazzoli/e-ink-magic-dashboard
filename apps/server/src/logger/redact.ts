/**
 * Redaction of log data (AGENTS.md rule 9: secrets never in logs) [PROPOSED, ADR-0018, card 1.16].
 *
 * The logger sends each value through `redact` before pino writes it. pino `redact` paths are
 * not enough: they match fixed paths, not a key at any depth, and they never look into strings
 * (an error message, a stack, a URL).
 *
 * What is redacted:
 * - The value of a sensitive key, at any depth (case and `-`, `_`, `.` are ignored in the
 *   key). Booleans, `null` and `undefined` stay: they cannot carry a secret, and
 *   `{ hasToken: true }` stays useful.
 * - In each string: URLs (userinfo removed, the value of each query parameter and the fragment
 *   replaced; the names of the query parameters stay), `Bearer`/`Basic` credentials,
 *   `Authorization:`/`Cookie:` headers up to the end of the line, and `<sensitive key>=<value>`
 *   or `<sensitive key>: <value>` (also JSON `"key":"value"`, a JSON array or object as the
 *   value, and a quoted value with no closing quote, up to the end of the line). A query
 *   parameter with no `=` loses its name too (it can be the secret).
 * - Errors: `message`, `stack`, `cause` (all the chain), `errors` of an `AggregateError` and the
 *   own properties of the error (for example `headers` or `config` of an HTTP error).
 *
 * Known over-redaction (see ADR-0018): a key that only contains a sensitive word
 * (`themeToken`); the word after `Bearer` or `Basic` in prose (`Basic authentication failed`).
 *
 * Not covered (see ADR-0018): a secret in free text with no key or URL around it; a secret in
 * a path segment of a URL (`/bot<token>/`); a secret that is encoded (base64, percent-encoded
 * key names); a key that is not sensitive by name and that the caller did not add with
 * `sensitiveKeys`; a relative path with a query (`/x?k=v`) in free text (only a full URL with
 * a scheme is found in text; `redactUrl` handles a relative path).
 */

export const REDACTED = '[REDACTED]';

/** A key that contains one of these words (after normalization) is sensitive. */
const sensitiveWords = [
  'password',
  'passwd',
  'passphrase',
  'psk',
  'secret',
  'token',
  'authorization',
  'cookie',
  'credential',
  'apikey',
  'privatekey',
  'signature',
  'sessionid',
  'bearer',
] as const;

/** A key that is equal to one of these words (after normalization) is sensitive. */
/** Not `pin`: in this project a pin is usually a GPIO pin (`{ pin: 24 }`). */
const sensitiveExactKeys = ['auth', 'sig', 'jwt', 'otp', 'pwd', 'sid'] as const;

const MAX_DEPTH = 10;

const normalizeKey = (key: string) => key.toLowerCase().replace(/[-_.\s]/g, '');

export type RedactorOptions = {
  /**
   * More key names to redact, for example the `name` of each `apiKey({ in, name })` of the
   * provider manifests: a provider can choose any name. Compared after normalization.
   */
  sensitiveKeys?: readonly string[];
};

export type Redactor = {
  /** Returns a redacted deep copy that JSON can serialize. It never changes `value`. */
  redact(value: unknown): unknown;
  /** Redacts the credentials that it finds in a free text. */
  redactText(text: string): string;
};

/**
 * Redacts a URL: removes the userinfo, replaces the value of each query parameter and the
 * fragment. The names of the query parameters stay. A path without a scheme (`/api/x?y=1`, the
 * `url` of an HTTP request) gives a path. A text that is not a URL loses all after `?` or `#`.
 */
export function redactUrl(raw: string): string {
  const isRelative = raw.startsWith('/') && !raw.startsWith('//');
  let url: URL;
  try {
    url = isRelative ? new URL(raw, 'http://relative.invalid') : new URL(raw);
  } catch {
    return raw.replace(/\/\/[^/\s]*@/, '//').replace(/[?#].*$/s, (rest) => (rest.length > 1 ? `?${REDACTED}` : rest));
  }
  // A parameter with no `=` (`?<token>`) can be the secret itself: its name is replaced too.
  const params = url.search
    .slice(1)
    .split('&')
    .filter((param) => param.length > 0)
    .map((param) => {
      const equals = param.indexOf('=');
      return equals === -1 ? REDACTED : `${param.slice(0, equals)}=${REDACTED}`;
    });
  const query = params.length > 0 ? `?${params.join('&')}` : '';
  const hash = url.hash.length > 1 ? `#${REDACTED}` : '';
  const prefix = isRelative ? '' : `${url.protocol}//${url.host}`;
  return `${prefix}${url.pathname}${query}${hash}`;
}

/** A full URL with a scheme in a free text. It stops at white space, quotes and angle brackets. */
const urlInText = /(?<![a-z0-9+.-])(?=([a-z][a-z0-9+.-]*))\1:\/\/[^\s"'<>`]+/gi;
/** `Bearer <token>` and `Basic <base64>`. */
const authSchemeInText = /\b(bearer|basic)(\s+)[A-Za-z0-9\-._~+/]+=*/gi;
/** An `Authorization:` or a `Cookie:` header: all the value up to the end of the line. */
const headerLineInText = /\b((?:proxy-)?authorization|(?:set-)?cookie)(\s*:\s*)[^\r\n]+/gi;

/** The end of a bare value: white space, `&`, `,`, `;`, a quote, `}` or `]`. */
const bareValueStop = /[\s&,;"'}\]]/;

/**
 * The index just after the value that starts at `start` (`start` if there is no value).
 * - A quoted value ends at its closing quote; with no closing quote (a truncated body), at the
 *   end of the line.
 * - A JSON array or object ends at its matching bracket (strings in it are skipped); with no
 *   matching bracket, at the end of the text.
 * - A bare value ends at `bareValueStop`.
 * Each character is read once: linear time.
 */
function valueEnd(text: string, start: number): number {
  const first = text.charAt(start);
  if (first === '"' || first === "'") {
    for (let i = start + 1; i < text.length; i += 1) {
      const char = text.charAt(i);
      if (first === '"' && char === '\\') i += 1;
      else if (char === first) return i + 1;
      else if (char === '\n' || char === '\r') return i;
    }
    return text.length;
  }
  if (first === '[' || first === '{') {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i += 1) {
      const char = text.charAt(i);
      if (inString) {
        if (char === '\\') i += 1;
        else if (char === '"') inString = false;
      } else if (char === '"') inString = true;
      else if (char === '[' || char === '{') depth += 1;
      else if (char === ']' || char === '}') {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
    }
    return text.length;
  }
  let i = start;
  while (i < text.length && !bareValueStop.test(text.charAt(i))) i += 1;
  return i;
}

export function createRedactor(options: RedactorOptions = {}): Redactor {
  const extraKeys = new Set((options.sensitiveKeys ?? []).map(normalizeKey).filter((key) => key.length > 0));
  const exactKeys = new Set<string>([...sensitiveExactKeys, ...extraKeys]);

  const isSensitiveKey = (key: string) => {
    const normalized = normalizeKey(key);
    return exactKeys.has(normalized) || sensitiveWords.some((word) => normalized.includes(word));
  };

  // `<key><sep>`, with optional quotes around the key (JSON). The regex finds each word
  // (`[\w.-]+`, so also `api_key`, `X-Api-Key`, `session.id`) and `isSensitiveKey` decides, as
  // for object keys. Linear time: the word starts only where no word character is before it, and
  // `(?=(...))\2` takes the whole word with no backtracking (a long log line on a Pi 2). The value
  // after the separator is found by `valueEnd`, not by the regex.
  const keyInText = /(["']?)(?<![\w.-])(?=([\w.-]+))\2\1(\s*[:=]\s*)(?!\[REDACTED\])/g;

  // An exec loop, not `replace`: when a word is not sensitive (`Error: token=x` starts with
  // `Error`), the search goes on just after the word, so its value can still be a key.
  const redactKeyValues = (text: string): string => {
    const pattern = new RegExp(keyInText.source, 'g');
    let out = '';
    let copied = 0;
    for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
      const [whole, quote = '', key = ''] = match;
      const valueStart = match.index + whole.length;
      const end = isSensitiveKey(key) ? valueEnd(text, valueStart) : valueStart;
      if (end === valueStart) {
        pattern.lastIndex = match.index + quote.length + key.length;
        continue;
      }
      const first = text.charAt(valueStart);
      const valueQuote = first === '"' || first === "'" ? first : '';
      const closed = valueQuote !== '' && end - valueStart > 1 && text.charAt(end - 1) === valueQuote;
      out += `${text.slice(copied, valueStart)}${valueQuote}${REDACTED}${closed ? valueQuote : ''}`;
      copied = end;
      pattern.lastIndex = end;
    }
    return out + text.slice(copied);
  };

  const redactText = (text: string): string =>
    redactKeyValues(
      text
        .replace(urlInText, (url: string) => redactUrl(url))
        .replace(headerLineInText, (_match, name: string, sep: string) => `${name}${sep}${REDACTED}`)
        .replace(authSchemeInText, (_match, scheme: string, space: string) => `${scheme}${space}${REDACTED}`),
    );

  const walk = (value: unknown, depth: number, ancestors: object[]): unknown => {
    if (typeof value === 'string') return redactText(value);
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'function' || typeof value === 'symbol') return undefined;
    if (value === null || typeof value !== 'object') return value;
    if (ancestors.includes(value)) return '[Circular]';
    if (depth >= MAX_DEPTH) return '[Truncated]';
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return `[Binary ${value.byteLength} bytes]`;
    if (value instanceof URL) return redactUrl(value.href);
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();

    const inner = [...ancestors, value];
    const next = (child: unknown) => walk(child, depth + 1, inner);

    if (Array.isArray(value)) return value.map(next);
    if (value instanceof Set) return [...value].map(next);
    if (value instanceof Map) {
      return walkEntries(
        [...value.entries()].map(([key, entry]) => [String(key), entry] as const),
        next,
      );
    }
    if (value instanceof Error) return walkError(value, next);
    return walkEntries(Object.entries(value), next);
  };

  const walkEntries = (entries: ReadonlyArray<readonly [string, unknown]>, next: (child: unknown) => unknown) => {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of entries) {
      if (isSensitiveKey(key) && entry !== null && entry !== undefined && typeof entry !== 'boolean') {
        out[key] = REDACTED;
      } else {
        const redacted = next(entry);
        if (redacted !== undefined) out[key] = redacted;
      }
    }
    return out;
  };

  const walkError = (error: Error, next: (child: unknown) => unknown) => {
    // `name`, `message`, `stack` and `cause` are own but not enumerable on a native error.
    const out = walkEntries(Object.entries(error), next);
    // A thrown object can have a `name` or a `message` that is not a string.
    const textOrValue = (value: unknown) => (typeof value === 'string' ? redactText(value) : next(value));
    out['type'] = textOrValue(error.name);
    out['message'] = textOrValue(error.message);
    if (typeof error.stack === 'string') out['stack'] = redactText(error.stack);
    if (error.cause !== undefined) out['cause'] = next(error.cause);
    if (error instanceof AggregateError) out['errors'] = next(error.errors);
    return out;
  };

  return { redact: (value) => walk(value, 0, []), redactText };
}
