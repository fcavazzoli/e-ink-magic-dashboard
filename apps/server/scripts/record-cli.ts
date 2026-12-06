import path from 'node:path';
import { parseArgs } from 'node:util';
import { runProvider, type AnyProvider, type HttpClient, type HttpRequest, type HttpResponse, type Timers } from '@magicdashboard/sdk/provider';
import type { AnyCapability, ProviderAuth } from '@magicdashboard/sdk/manifest';

// The `pnpm record <provider>` CLI (card 1.36) [PROPOSED, ADR-0018, row "pnpm record"]. It runs
// one provider of the registry one time through the SDK runner with a real `http` of the server,
// and writes each request and its response as one line of a recording (JSON lines, the format of
// the provider kit of card 1.35). The credential comes from an environment variable or a file,
// never from the command line. Each copy of it is `REDACTED`, and the CLI writes nothing if the
// output still contains it.
//
// The `http` comes from `makeClient`: the entry (`record.ts`) gives only `createHttpClient` of the
// server (HTTPS, the hosts of the manifest, no loopback). Only the tests give the loopback client
// of card 1.17, for a local fake server.

/** The value of a credential in a recording (the same as `REDACTED` of the provider kit). */
export const REDACTED = 'REDACTED';

/** The default environment variable of the credential. */
export const TOKEN_VARIABLE = 'MAGICDASHBOARD_RECORD_TOKEN';

/** A shorter credential is refused: each copy of it is replaced in the recording, so a short one would change other text. */
export const MIN_TOKEN_LENGTH = 8;

export const usage = `Usage: pnpm record <provider> [--capability <id>] [--query <json>] [--config <json>] [--name <file.jsonl>] [--out <file.jsonl>] [--token-env <NAME> | --token-file <path>]

  --capability  The capability to request. Default: the only capability of the provider.
  --query       The query, as JSON. Default: examples.query of the capability, else {}.
  --config      The configuration of the provider, as JSON (no secrets). Default: {}.
  --name        The file in packages/providers/src/<provider>/recordings/. Default: <capability id with - for .>.jsonl.
  --out         Write to this file instead.
  --token-env   The environment variable with the credential. Default: ${TOKEN_VARIABLE} (used only if it is set and the provider has auth).
  --token-file  A file with the credential (one line; the spaces and line ends around it are removed).

The credential is never an argument. Each copy of it is written as ${REDACTED}; if a copy is still in the output, nothing is written.`;

/** One line of a recording (`recordingLineSchema` of the provider kit). */
export type RecordingLine = {
  readonly request: { readonly method: 'GET' | 'POST'; readonly url: string; readonly headers?: Record<string, string>; readonly body?: string };
  readonly response: { readonly status: number; readonly headers: Record<string, string>; readonly body: string };
};

const hexOf = (value: number, digits: number): string => value.toString(16).padStart(digits, '0');
/** A hex digit in upper or lower case: `a` → `[aA]`. */
const anyCase = (hex: string): string => [...hex].map((digit) => (/[a-f]/.test(digit) ? `[${digit}${digit.toUpperCase()}]` : digit)).join('');
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The JSON short escapes of a character (`\/` is the escape of PHP `json_encode`). */
const jsonShortEscapes: Readonly<Record<string, string>> = { '"': '\\"', '\\': '\\\\', '/': '\\/' };

/**
 * A pattern that matches the credential in each encoding of a URL, a form, a header or a JSON
 * string, also when the encodings are mixed: each character is raw, `%XX` of its UTF-8 bytes
 * (upper or lower case), `\uXXXX` (upper or lower case), its JSON short escape, or `+` for a space.
 */
export const secretPattern = (token: string): RegExp => {
  const characters = [...token].map((character) => {
    const forms = [escapeRegExp(character)];
    forms.push([...new TextEncoder().encode(character)].map((byte) => `%${anyCase(hexOf(byte, 2))}`).join(''));
    const units = Array.from({ length: character.length }, (_unused, index) => character.charCodeAt(index));
    forms.push(units.map((unit) => `\\\\[uU]${anyCase(hexOf(unit, 4))}`).join(''));
    const short = jsonShortEscapes[character];
    if (short !== undefined) forms.push(escapeRegExp(short));
    if (character === ' ') forms.push('\\+');
    return `(?:${forms.join('|')})`;
  });
  return new RegExp(characters.join(''), 'g');
};

/** Each run of `%XX` decoded as UTF-8; a run that is not valid UTF-8 stays as it is. */
const percentDecoded = (text: string): string =>
  text.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });

const jsonCharacters: Readonly<Record<string, string>> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/** The JSON escapes (`\uXXXX`, `\/`, `\"`, ...) decoded; any other text stays as it is. */
const jsonUnescaped = (text: string): string =>
  text.replace(/\\(?:[uU]([0-9a-fA-F]{4})|(.))/g, (match, hex: string | undefined, short: string | undefined) => {
    if (hex !== undefined) return String.fromCharCode(Number.parseInt(hex, 16));
    if (short === undefined) return match;
    return jsonCharacters[short] ?? short;
  });

/**
 * `true` if the raw credential is in `text`, or in `text` after the URL, form and JSON decodings
 * (up to three levels, in each order). It is a different mechanism from the redaction: the CLI
 * runs it on each decoded field of the output and writes nothing when it finds the credential.
 */
export const containsSecret = (text: string, token: string): boolean => {
  let texts = new Set([text]);
  for (let level = 0; level <= 3; level++) {
    if ([...texts].some((item) => item.includes(token))) return true;
    texts = new Set([...texts].flatMap((item) => [percentDecoded(item), percentDecoded(item.replaceAll('+', ' ')), jsonUnescaped(item)]));
  }
  return [...texts].some((item) => item.includes(token));
};

/** The fields of a recording line in which the credential can be: the URLs, the header names and values, and the bodies. */
const fieldsOf = (line: RecordingLine): string[] => [
  line.request.url,
  ...Object.entries(line.request.headers ?? {}).flat(),
  line.request.body ?? '',
  ...Object.entries(line.response.headers).flat(),
  line.response.body,
];

/** `true` if a field of a line, or the text of the file, contains the credential in a form that the redaction did not replace. */
export const recordingHasSecret = (lines: readonly RecordingLine[], text: string, token: string): boolean =>
  containsSecret(text, token) || lines.some((line) => fieldsOf(line).some((field) => containsSecret(field, token)));

const scrub = (text: string, pattern: RegExp | undefined): string => (pattern === undefined ? text : text.replace(pattern, REDACTED));

const scrubRecord = (record: Readonly<Record<string, string>>, pattern: RegExp | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(record).map(([name, value]) => [scrub(name, pattern), scrub(value, pattern)]));

/** Response headers whose value is always a credential of the session. */
const sessionHeaders = new Set(['set-cookie', 'authorization', 'proxy-authorization']);

/** The URL of a request with the `query` of the request, as the `http` of the server sends it. */
const fullUrl = (url: string, init: HttpRequest): URL => {
  const target = new URL(url);
  for (const [name, value] of Object.entries(init.query ?? {})) target.searchParams.append(name, String(value));
  return target;
};

/**
 * The request line: what the provider asked for, plus the credential where `auth` puts it (the
 * client of the server adds it, so the provider never has it), as `REDACTED`.
 */
const requestLine = (url: string, init: HttpRequest, auth: ProviderAuth, withCredential: boolean): RecordingLine['request'] => {
  const target = fullUrl(url, init);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(init.headers ?? {})) headers[name.toLowerCase()] = value;
  if (withCredential && auth.kind === 'bearer') headers['authorization'] = REDACTED;
  if (withCredential && auth.kind === 'apiKey' && auth.in === 'header') headers[auth.name.toLowerCase()] = REDACTED;
  if (withCredential && auth.kind === 'apiKey' && auth.in === 'query') target.searchParams.set(auth.name, REDACTED);
  return {
    method: init.method ?? 'GET',
    url: target.href,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(init.body !== undefined ? { body: init.body } : {}),
  };
};

const textResponse = (status: number, headers: Readonly<Record<string, string>>, body: string): HttpResponse => ({
  status,
  headers,
  text: async () => body,
  json: async () => JSON.parse(body) as unknown,
  bytes: async () => new TextEncoder().encode(body),
});

/**
 * A client that sends each request through `client` and records it with its response, already
 * redacted. The provider gets the real response (it reads the body as text one time).
 */
export const recordingClient = (client: HttpClient, auth: ProviderAuth, token: string | undefined): { client: HttpClient; lines: RecordingLine[] } => {
  const lines: RecordingLine[] = [];
  const pattern = token === undefined ? undefined : secretPattern(token);
  return {
    lines,
    client: {
      async request(url, init) {
        const response = await client.request(url, init);
        const body = await response.text();
        const request = requestLine(url, init, auth, token !== undefined);
        const responseHeaders: Record<string, string> = {};
        for (const [name, value] of Object.entries(response.headers)) responseHeaders[name.toLowerCase()] = sessionHeaders.has(name.toLowerCase()) ? REDACTED : value;
        lines.push({
          request: {
            ...request,
            url: scrub(request.url, pattern),
            ...(request.headers !== undefined ? { headers: scrubRecord(request.headers, pattern) } : {}),
            ...(request.body !== undefined ? { body: scrub(request.body, pattern) } : {}),
          },
          response: { status: response.status, headers: scrubRecord(responseHeaders, pattern), body: scrub(body, pattern) },
        });
        return textResponse(response.status, response.headers, body);
      },
    },
  };
};

/** The text of a recording file: one JSON line for each pair. */
export const recordingText = (lines: readonly RecordingLine[]): string => lines.map((line) => `${JSON.stringify(line)}\n`).join('');

export type RecordDeps = {
  /** The provider registry (`providers` of `@magicdashboard/providers`). */
  readonly providers: readonly AnyProvider[];
  /** The `http` of one provider with its credential. The entry gives `createHttpClient`; only tests give the loopback client. */
  readonly makeClient: (provider: AnyProvider, credential: string | undefined) => HttpClient;
  readonly timers: Timers;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The repo root: the recording goes to `packages/providers/src/<id>/recordings/` in it. */
  readonly repoRoot: string;
  /** The folder of the person, for `--out` and `--token-file`. */
  readonly cwd: string;
  readonly readFile: (file: string) => Promise<string>;
  readonly writeFile: (file: string, text: string) => Promise<void>;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
};

class UsageError extends Error {}

const parseJson = (option: string, value: string | undefined): unknown => {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new UsageError(`--${option} is not JSON.`);
  }
};

/**
 * The credential from `--token-file` or from the environment variable, or `undefined`. The
 * default variable is read only for a provider with auth, so a provider with `auth: none` can be
 * recorded while it is set; an explicit option for such a provider is still refused.
 */
const tokenOf = async (
  values: { 'token-env'?: string | undefined; 'token-file'?: string | undefined },
  auth: ProviderAuth,
  deps: RecordDeps,
): Promise<string | undefined> => {
  if (values['token-env'] !== undefined && values['token-file'] !== undefined) throw new UsageError('Give --token-env or --token-file, not both.');
  let token: string | undefined;
  if (values['token-file'] !== undefined) {
    try {
      token = (await deps.readFile(path.resolve(deps.cwd, values['token-file']))).trim();
    } catch {
      throw new UsageError(`The token file ${values['token-file']} cannot be read.`);
    }
    if (token === '') throw new UsageError(`The token file ${values['token-file']} is empty.`);
  } else if (values['token-env'] !== undefined || auth.kind !== 'none') {
    const name = values['token-env'] ?? TOKEN_VARIABLE;
    token = deps.env[name];
    if (values['token-env'] !== undefined && (token === undefined || token === '')) throw new UsageError(`The environment variable ${name} is not set.`);
    if (token === '') token = undefined;
  }
  if (token !== undefined && /[\r\n]/.test(token)) throw new UsageError('The credential has more than one line.');
  if (token !== undefined && token.length < MIN_TOKEN_LENGTH) throw new UsageError(`The credential is shorter than ${MIN_TOKEN_LENGTH} characters: it cannot be redacted safely.`);
  return token;
};

/** Runs `pnpm record`. It never throws: it gives the exit code (0 written, 1 failed, 2 usage). */
export const runRecordCli = async (argv: readonly string[], deps: RecordDeps): Promise<number> => {
  try {
    const { values, positionals } = (() => {
      try {
        return parseArgs({
          args: [...argv],
          allowPositionals: true,
          strict: true,
          options: {
            capability: { type: 'string' },
            query: { type: 'string' },
            config: { type: 'string' },
            name: { type: 'string' },
            out: { type: 'string' },
            'token-env': { type: 'string' },
            'token-file': { type: 'string' },
          },
        });
      } catch (error) {
        throw new UsageError(error instanceof Error ? error.message : String(error));
      }
    })();
    if (positionals.length !== 1) throw new UsageError(`Give exactly one provider id (got ${positionals.length}).`);
    const id = positionals[0] as string;
    const provider = deps.providers.find((item) => item.manifest.id === id);
    if (provider === undefined) {
      const ids = deps.providers.map((item) => item.manifest.id);
      throw new UsageError(`Unknown provider "${id}". The registry has: ${ids.length === 0 ? 'no provider' : ids.join(', ')}.`);
    }
    const provides = provider.manifest.provides;
    let capability: AnyCapability | undefined;
    if (values.capability !== undefined) {
      capability = provides.find((cap) => cap.id === values.capability);
      if (capability === undefined) throw new UsageError(`${id} does not provide ${values.capability}. It provides: ${provides.map((cap) => cap.id).join(', ')}.`);
    } else if (provides.length === 1) {
      capability = provides[0];
    } else {
      throw new UsageError(`${id} provides more than one capability: give --capability (${provides.map((cap) => cap.id).join(', ')}).`);
    }
    if (capability === undefined) throw new UsageError(`${id} provides no capability.`);
    if (values.name !== undefined && values.out !== undefined) throw new UsageError('Give --name or --out, not both.');
    if (values.name !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]*\.jsonl$/.test(values.name)) throw new UsageError('--name must be a file name that ends in .jsonl (no folder).');

    const auth = provider.manifest.auth;
    const token = await tokenOf(values, auth, deps);
    if (token !== undefined && auth.kind === 'none') throw new UsageError(`${id} has no auth (manifest.auth is none): a credential would not be sent.`);
    if (token === undefined && auth.kind !== 'none' && !auth.optional) {
      throw new UsageError(`${id} needs a credential: set ${TOKEN_VARIABLE}, or give --token-env or --token-file.`);
    }

    const query = parseJson('query', values.query) ?? capability.examples.query ?? {};
    const config = parseJson('config', values.config) ?? {};
    const out = values.out !== undefined
      ? path.resolve(deps.cwd, values.out)
      : path.join(deps.repoRoot, 'packages/providers/src', id, 'recordings', values.name ?? `${capability.id.replaceAll('.', '-')}.jsonl`);

    const recorder = recordingClient(deps.makeClient(provider, token), auth, token);
    const result = await runProvider(provider, capability, { query, config, http: recorder.client, timers: deps.timers });
    if (!result.ok) {
      deps.stderr(`The provider gave the error ${result.error.code}, not data of ${capability.id}: nothing is written.`);
      return 1;
    }
    if (recorder.lines.length === 0) {
      deps.stderr(`${id} sent no request: nothing is written.`);
      return 1;
    }
    const text = recordingText(recorder.lines);
    if (token !== undefined && recordingHasSecret(recorder.lines, text, token)) {
      deps.stderr('The output still contains the credential: nothing is written.');
      return 1;
    }
    await deps.writeFile(out, text);
    deps.stdout(`wrote ${recorder.lines.length} request(s) of ${id} (${capability.id}) to ${out}`);
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      deps.stderr(`${error.message}\n\n${usage}`);
      return 2;
    }
    // Never the message of an unknown error: it can contain the credential.
    deps.stderr(`pnpm record failed (${error instanceof Error ? error.name : 'unknown error'}): nothing is written.`);
    return 1;
  }
};
