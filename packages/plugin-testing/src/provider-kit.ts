import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';
import type { AnyCapability } from '@magicdashboard/sdk/manifest';
import { ProviderError, runProvider, systemTimers, z, type AnyProvider, type HttpClient, type HttpRequest, type HttpResponse, type Timers } from '@magicdashboard/sdk/provider';
import type { SlotErrorCode } from '@magicdashboard/types';
import { repoRootOf } from './golden.js';
import type { KitProblem } from './problems.js';

// The provider kit (ADR-0011, "Contributor experience" item 5; card 1.35) [PROPOSED, ADR-0018].
// It runs a provider through the real runner of the SDK (`runProvider`) with an `HttpClient` of
// the kit: no network. The client answers from a recording, or with a fixed 401, 429 or timeout,
// and it reports each request to a host that is not in the `hosts` of the manifest.

/**
 * One line of a recording: one redacted request and its response, in JSON (JSON lines: one line
 * for each pair, in the order of the requests). `pnpm record` (card 1.36) writes them; a
 * credential in the URL or in a header is `REDACTED`.
 */
export const recordingLineSchema = z.object({
  request: z.object({
    method: z.enum(['GET', 'POST']),
    /** The absolute URL with the query string. */
    url: z.string(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.string().optional(),
  }),
  response: z.object({
    status: z.number().int().min(100).max(599),
    /** Header names in lowercase. */
    headers: z.record(z.string(), z.string()).default({}),
    /** The body as text. */
    body: z.string().default(''),
  }),
});
export type RecordingLine = z.output<typeof recordingLineSchema>;

/** The value of a credential in a recording. */
export const REDACTED = 'REDACTED';

/** Parses a recording (JSON lines). An empty line is skipped; a line that does not parse throws with its number. */
export const parseRecording = (text: string, name = 'recording'): RecordingLine[] =>
  text.split('\n').flatMap((line, index) => {
    if (line.trim() === '') return [];
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new SyntaxError(`${name}:${index + 1} is not JSON`);
    }
    const parsed = recordingLineSchema.safeParse(json);
    if (!parsed.success) throw new TypeError(`${name}:${index + 1} is not a recording line: ${parsed.error.message}`);
    return [parsed.data];
  });

/** One case of a provider: one capability, one query and its recording. */
export type ProviderCase = {
  readonly name: string;
  readonly capability: AnyCapability;
  readonly query: unknown;
  /** The configuration of the provider. Default: `{}`. */
  readonly config?: unknown;
  /**
   * The recording of the case: the file `recordings/<recording>` of the provider folder, or its
   * lines. Without a recording, the provider must not send a request in the data run.
   */
  readonly recording?: string | readonly RecordingLine[];
};

export type TestProviderOptions = {
  readonly cases: readonly ProviderCase[];
  /** The provider folder. Default: `packages/providers/src/<id>/` in the repo of the current folder. */
  readonly dir?: URL;
  /**
   * The deadline of each run of the runner. Default: `KIT_TIMEOUT_MS`, less than the 5 s of a
   * Vitest test, so a provider that never ends gives a problem that names the case.
   */
  readonly timeoutMs?: number;
  /** The timers of the runner deadline. Default: the system timers (they fire only for a provider that never ends). */
  readonly timers?: Timers;
};

/** The default deadline of one run of the kit. The recordings answer at once, so a run that takes longer never ends. */
export const KIT_TIMEOUT_MS = 2_000;

/** What happened in one case. */
export type ProviderCaseResult = {
  readonly name: string;
  /** The number of requests of the data run. */
  readonly requests: number;
  /** The code of each error run, or `not-applicable` when the provider sent no request. */
  readonly errors: Readonly<Record<'401' | '429' | 'timeout', SlotErrorCode | 'ok' | 'not-applicable'>>;
};

export type ProviderReport = { readonly cases: readonly ProviderCaseResult[]; readonly problems: readonly KitProblem[] };


const textResponse = (status: number, headers: Readonly<Record<string, string>>, body: string): HttpResponse => ({
  status,
  headers,
  text: async () => body,
  json: async () => {
    try {
      return JSON.parse(body) as unknown;
    } catch {
      throw new ProviderError('schema', 'The response is not valid JSON.');
    }
  },
  bytes: async () => new TextEncoder().encode(body),
});

/** The URL of a request with the `query` of the request, as the real `http` sends it. */
const fullUrl = (url: string, init: HttpRequest): URL => {
  const target = new URL(url);
  for (const [name, value] of Object.entries(init.query ?? {})) target.searchParams.append(name, String(value));
  return target;
};

/** Two URLs are the same request when only the values that are `REDACTED` in the recording differ. */
const sameUrl = (recorded: string, actual: URL): boolean => {
  let expected: URL;
  try {
    expected = new URL(recorded);
  } catch {
    return false;
  }
  if (expected.origin !== actual.origin || expected.pathname !== actual.pathname) return false;
  const params = (url: URL) => [...url.searchParams.entries()].filter(([name]) => expected.searchParams.get(name) !== REDACTED).sort();
  return JSON.stringify(params(expected)) === JSON.stringify(params(actual));
};

/**
 * The headers of the request that differ from the recording: only the headers that the provider
 * sends and that the recording has with a value that is not `REDACTED` (the real client adds
 * more headers, for example the credential, and `pnpm record` writes them too).
 */
const differentHeaders = (recorded: Readonly<Record<string, string>> | undefined, sent: Readonly<Record<string, string>> | undefined): string[] => {
  const byName = new Map(Object.entries(recorded ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
  return Object.entries(sent ?? {})
    .filter(([name, value]) => {
      const expected = byName.get(name.toLowerCase());
      return expected !== undefined && expected !== REDACTED && expected !== value;
    })
    .map(([name]) => name.toLowerCase());
};

/** Why a recording line is not the answer of a request with the same method and URL, or `undefined` when it is. */
const mismatchOf = (line: RecordingLine, init: HttpRequest): string | undefined => {
  if (line.request.body !== undefined && line.request.body !== init.body) return 'the body is different';
  if (line.request.body === undefined && init.body !== undefined && init.body !== '') return 'the recording has no body';
  const headers = differentHeaders(line.request.headers, init.headers);
  if (headers.length > 0) return `the header ${headers.join(', ')} is different`;
  return undefined;
};

type Answer = (url: URL, init: HttpRequest) => Promise<HttpResponse>;

/**
 * Why the real client (card 1.17, `apps/server/src/http/client.ts`) stops this URL, or
 * `undefined`: the same rules in production (no loopback mode). `url` and `host_not_allowed`
 * both give the slot code `unknown`.
 */
const urlFailureOf = (target: URL, hosts: ReadonlySet<string>): { kind: 'url-not-allowed' | 'host-not-allowed'; detail: string } | undefined => {
  if (target.protocol !== 'https:') return { kind: 'url-not-allowed', detail: `the scheme ${target.protocol} is not https:` };
  if (target.username !== '' || target.password !== '') return { kind: 'url-not-allowed', detail: `a request URL to ${target.hostname} has a user name or a password` };
  if (target.port !== '') return { kind: 'url-not-allowed', detail: `the port ${target.port} of ${target.hostname} is not the default port of https:` };
  if (isIP(target.hostname.replace(/^\[(.*)\]$/, '$1')) !== 0) return { kind: 'host-not-allowed', detail: `${target.hostname} is an IP address, not a host of manifest.hosts` };
  if (!hosts.has(target.hostname)) return { kind: 'host-not-allowed', detail: `${target.protocol}//${target.hostname} is not an https host of manifest.hosts` };
  return undefined;
};

/** A client of the kit: it checks the scheme and the host of each request, then answers with `answer`. */
const kitClient = (provider: AnyProvider, caseName: string, problems: KitProblem[], answer: Answer): { client: HttpClient; requests: () => number } => {
  let count = 0;
  const hosts = new Set(provider.manifest.hosts);
  const client: HttpClient = {
    async request(url, init) {
      count++;
      let target: URL;
      try {
        target = fullUrl(url, init);
      } catch {
        problems.push({ kind: 'host-not-allowed', case: caseName, detail: 'a request URL does not parse' });
        throw new ProviderError('unknown', 'The URL is not permitted.');
      }
      const failure = urlFailureOf(target, hosts);
      if (failure !== undefined) {
        problems.push({ kind: failure.kind, case: caseName, detail: failure.detail });
        // The same code as the real `http` (card 1.17): `url` and `host_not_allowed` → `unknown`.
        throw new ProviderError('unknown', failure.kind === 'url-not-allowed' ? 'The URL is not permitted.' : 'The host is not in the hosts of the provider manifest.');
      }
      return answer(target, init);
    },
  };
  return { client, requests: () => count };
};

const recordingOf = async (testCase: ProviderCase, dir: URL): Promise<RecordingLine[]> => {
  if (testCase.recording === undefined) return [];
  if (typeof testCase.recording !== 'string') return [...testCase.recording];
  const file = new URL(`recordings/${testCase.recording}`, dir);
  return parseRecording(await readFile(file, 'utf8'), testCase.recording);
};

/** The answer of each error run, and the code that the runner must give. */
const errorRuns: readonly { name: '401' | '429' | 'timeout'; expected: SlotErrorCode; answer: Answer }[] = [
  { name: '401', expected: 'auth', answer: async () => textResponse(401, { 'content-type': 'application/json' }, '{"error":"unauthorized"}') },
  { name: '429', expected: 'rate_limited', answer: async () => textResponse(429, { 'content-type': 'application/json', 'retry-after': '30' }, '{"error":"rate limited"}') },
  // The deadline of the real `http` (card 1.17): `ProviderError('timeout')`.
  { name: 'timeout', expected: 'timeout', answer: () => Promise.reject(new ProviderError('timeout', 'The service did not answer in time.')) },
];

/**
 * Checks a provider (ADR-0011, "Contributor experience" item 5). For each case, through the SDK
 * runner:
 *
 * - data run: the client answers each request with the next unused line of the recording with
 *   the same method and URL (only the query values that are `REDACTED` in the recording can
 *   differ), the same body, and the same value for each header that the provider sends and the
 *   recording has (not `REDACTED`); the runner must give valid data of the capability in
 *   `timeoutMs`, and each line must be used;
 * - 401, 429 and timeout runs: the client answers each request with that failure; the runner must
 *   give the error `auth`, `rate_limited` and `timeout` (a provider that hides the failure, or
 *   maps it to a different code, is a problem). A provider that sends no request (for example the
 *   system provider) has nothing to normalize: `not-applicable`;
 * - in each run, a request that the real client stops is a problem: a scheme that is not
 *   `https:`, a user name or a password, a port that is not the default port, an IP address, or
 *   a host that is not in `manifest.hosts`.
 */
export const testProvider = async (provider: AnyProvider, options: TestProviderOptions): Promise<ProviderReport> => {
  const problems: KitProblem[] = [];
  const results: ProviderCaseResult[] = [];
  const dir = options.dir ?? new URL(`packages/providers/src/${provider.manifest.id}/`, repoRootOf(pathToFileURL(`${process.cwd()}/`)));
  const timers = options.timers ?? systemTimers();
  const timeoutMs = options.timeoutMs ?? KIT_TIMEOUT_MS;
  for (const testCase of options.cases) {
    const lines = await recordingOf(testCase, dir);
    const used = new Set<number>();
    const replay = kitClient(provider, testCase.name, problems, async (url, init) => {
      const method = init.method ?? 'GET';
      const candidates = lines.flatMap((line, i) => (!used.has(i) && line.request.method === method && sameUrl(line.request.url, url) ? [i] : []));
      const index = candidates.find((i) => mismatchOf(lines[i] as RecordingLine, init) === undefined);
      if (index === undefined) {
        const first = candidates[0];
        const why = first === undefined ? '' : ` (a line with the same method and URL does not match: ${mismatchOf(lines[first] as RecordingLine, init) ?? ''})`;
        problems.push({ kind: 'recording-missing', case: testCase.name, detail: `no recorded response for ${method} ${url.origin}${url.pathname}${why}` });
        throw new ProviderError('network', 'No recorded response.');
      }
      used.add(index);
      const { response } = lines[index] as RecordingLine;
      return textResponse(response.status, response.headers, response.body);
    });
    const run = (client: HttpClient) => runProvider(provider, testCase.capability, { query: testCase.query, config: testCase.config ?? {}, http: client, timers, timeoutMs });

    const data = await run(replay.client);
    if (!data.ok) problems.push({ kind: 'data-invalid', case: testCase.name, detail: `the runner gave the error ${data.error.code}, not data of ${testCase.capability.id}` });
    lines.forEach((line, index) => {
      if (!used.has(index)) problems.push({ kind: 'recording-unused', case: testCase.name, detail: `line ${index + 1} (${line.request.method} ${line.request.url}) was not requested` });
    });

    const errors: Record<string, SlotErrorCode | 'ok' | 'not-applicable'> = {};
    for (const errorRun of errorRuns) {
      const failing = kitClient(provider, `${testCase.name} (${errorRun.name})`, problems, errorRun.answer);
      const result = await run(failing.client);
      if (failing.requests() === 0) {
        errors[errorRun.name] = 'not-applicable';
        continue;
      }
      const code = result.ok ? 'ok' : result.error.code;
      errors[errorRun.name] = code;
      if (code !== errorRun.expected) {
        problems.push({
          kind: 'error-not-normalized',
          case: `${testCase.name} (${errorRun.name})`,
          detail: result.ok ? `the provider gave data, not the error ${errorRun.expected}` : `the error is ${code}, not ${errorRun.expected}`,
        });
      }
    }
    results.push({ name: testCase.name, requests: replay.requests(), errors: errors as ProviderCaseResult['errors'] });
  }
  return { cases: results, problems };
};
