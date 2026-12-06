import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { parseRecording } from '@magicdashboard/plugin-testing';
import { apiKey, bearer, defineProviderManifest, noAuth, type ProviderAuth } from '@magicdashboard/sdk/manifest';
import { defineProvider, fetcher, systemTimers, z, type AnyProvider } from '@magicdashboard/sdk/provider';
import type { HttpClientOptions } from '../src/http/client.ts';
import { createHttpClient } from '../src/http/http-client.ts';
import { createLoopbackHttpClient } from '../src/http/loopback.ts';
import { containsSecret, REDACTED, runRecordCli, TOKEN_VARIABLE, type RecordDeps } from './record-cli.ts';

// Card 1.36: `pnpm record` against a local fake server makes a recording in which a test token is
// redacted. The fake server listens on 127.0.0.1 and a fake resolver gives that address for the
// host of the manifest. Only this test gives the CLI the loopback client of card 1.17.

const HOST = 'api.example.test';
/** A test token with characters that URL and form encoding change. */
const TOKEN = 'test-token-Zx81!q+/=';

type Seen = { authorization?: string | undefined; url?: string | undefined };

let server: ReturnType<typeof createServer>;
let port: number;
let seen: Seen;
let folder: string;
/** The extra text of the body, from the echo of the credential: each test can echo it in a different encoding. */
let extraOf: (echo: string) => string;

beforeEach(async () => {
  seen = {};
  extraOf = () => '';
  // The fake service checks that the credential arrived, and echoes it in a header and in the body.
  server = createServer((request: IncomingMessage, response: ServerResponse) => {
    seen = { authorization: request.headers.authorization, url: request.url };
    const url = new URL(request.url ?? '/', 'http://localhost');
    const echo = request.headers.authorization ?? url.searchParams.get('api_key') ?? '';
    response.writeHead(200, { 'content-type': 'application/json', 'x-echo': echo, 'set-cookie': 'session=abc123' });
    const body = JSON.stringify({ symbol: url.searchParams.get('symbol'), price: 97_250.5, currency: 'USD', change: {}, debug: `you sent ${echo}` });
    response.end(`${body.slice(0, -1)}${extraOf(echo)}}`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  folder = await mkdtemp(path.join(tmpdir(), 'record-test-'));
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(folder, { recursive: true, force: true });
});

/** A provider of `market.quote` that requests the fake service on its port. */
const providerWith = (auth: ProviderAuth): AnyProvider =>
  defineProvider(
    defineProviderManifest({ id: 'fake-quotes', name: { es: 'Prueba', en: 'Test' }, auth, configSchema: z.object({}), hosts: [HOST], quota: {}, provides: [marketQuote] }),
    {
      fetch: {
        [marketQuote.id]: fetcher(marketQuote, async ({ query, http }) => {
          const response = await http.get(`http://${HOST}:${port}/v1/quote`, { query: { symbol: query.symbol } });
          return (await response.json()) as z.input<typeof marketQuote.data>;
        }),
      },
    },
  );

const clientOptions = (provider: AnyProvider, credential: string | undefined): HttpClientOptions => ({
  manifest: provider.manifest,
  credential,
  resolver: async () => [{ address: '127.0.0.1', family: 4 }],
  timers: systemTimers(),
  logger: { debug: () => {}, warn: () => {} },
});

const output: { stdout: string[]; stderr: string[] } = { stdout: [], stderr: [] };

const deps = (provider: AnyProvider, overrides: Partial<RecordDeps> = {}): RecordDeps => {
  output.stdout = [];
  output.stderr = [];
  return {
    providers: [provider],
    makeClient: (item, credential) => createLoopbackHttpClient(clientOptions(item, credential)),
    timers: systemTimers(),
    env: { [TOKEN_VARIABLE]: TOKEN },
    repoRoot: folder,
    cwd: folder,
    readFile: (file) => readFile(file, 'utf8'),
    writeFile: (file, text) => writeFile(file, text),
    stdout: (line) => output.stdout.push(line),
    stderr: (line) => output.stderr.push(line),
    ...overrides,
  };
};

const outFile = () => path.join(folder, 'quote.jsonl');

describe('pnpm record against a local fake server', () => {
  it('records a bearer token as REDACTED in the request, and each echo of it in the response', async () => {
    const code = await runRecordCli(['fake-quotes', '--out', 'quote.jsonl'], deps(providerWith(bearer())));
    expect(output.stderr).toEqual([]);
    expect(code).toBe(0);
    // The real token went to the service.
    expect(seen.authorization).toBe(`Bearer ${TOKEN}`);

    const text = await readFile(outFile(), 'utf8');
    expect(containsSecret(text, TOKEN)).toBe(false);
    const [line, ...more] = parseRecording(text);
    expect(more).toEqual([]);
    expect(line?.request.method).toBe('GET');
    expect(line?.request.url).toBe(`http://${HOST}:${port}/v1/quote?symbol=BTC`);
    expect(line?.request.headers).toEqual({ authorization: REDACTED });
    expect(line?.response.status).toBe(200);
    expect(line?.response.headers['x-echo']).toBe(`Bearer ${REDACTED}`);
    expect(line?.response.headers['set-cookie']).toBe(REDACTED);
    expect(JSON.parse(line?.response.body ?? '{}')).toMatchObject({ symbol: 'BTC', debug: `you sent Bearer ${REDACTED}` });
  });

  it('records an API key of the query string as REDACTED, with the token from a file (the spaces and line ends around it removed)', async () => {
    await writeFile(path.join(folder, 'token.txt'), ` ${TOKEN}\t \r\n\n`);
    const code = await runRecordCli(
      ['fake-quotes', '--token-file', 'token.txt', '--out', 'quote.jsonl', '--query', '{"symbol":"ETH"}'],
      deps(providerWith(apiKey({ in: 'query', name: 'api_key' })), { env: {} }),
    );
    expect(output.stderr).toEqual([]);
    expect(code).toBe(0);
    expect(new URL(seen.url ?? '', 'http://localhost').searchParams.get('api_key')).toBe(TOKEN);

    const text = await readFile(outFile(), 'utf8');
    expect(containsSecret(text, TOKEN)).toBe(false);
    const [line] = parseRecording(text);
    const url = new URL(line?.request.url ?? '');
    expect(url.searchParams.get('api_key')).toBe(REDACTED);
    expect(url.searchParams.get('symbol')).toBe('ETH');
    expect(line?.response.headers['x-echo']).toBe(REDACTED);
  });

  it('writes to recordings/<capability>.jsonl of the provider folder by default', async () => {
    const written: string[] = [];
    const code = await runRecordCli(['fake-quotes'], deps(providerWith(bearer()), { writeFile: async (file) => void written.push(file) }));
    expect(code).toBe(0);
    expect(written).toEqual([path.join(folder, 'packages/providers/src/fake-quotes/recordings/market-quote.jsonl')]);
  });

  it('with the client of the server (no loopback), the local fake server is refused and nothing is written', async () => {
    const written: string[] = [];
    const code = await runRecordCli(
      ['fake-quotes'],
      deps(providerWith(bearer()), {
        makeClient: (item, credential) => createHttpClient(clientOptions(item, credential)),
        writeFile: async (file) => void written.push(file),
      }),
    );
    expect(code).toBe(1);
    expect(seen).toEqual({});
    expect(written).toEqual([]);
    expect(output.stderr.join('\n')).toMatch(/nothing is written/);
  });

  it('refuses to run without the credential that the provider needs, or with a credential that is too short', async () => {
    const written: string[] = [];
    const writeFile = async (file: string) => void written.push(file);
    expect(await runRecordCli(['fake-quotes'], deps(providerWith(bearer()), { env: {}, writeFile }))).toBe(2);
    expect(await runRecordCli(['fake-quotes'], deps(providerWith(bearer()), { env: { [TOKEN_VARIABLE]: 'short' }, writeFile }))).toBe(2);
    expect(await runRecordCli(['fake-quotes', '--token-env', 'NOT_SET'], deps(providerWith(bearer()), { writeFile }))).toBe(2);
    expect(written).toEqual([]);
    expect(seen).toEqual({});
  });

  it('records a provider with no auth while the default variable is set, and sends it no credential', async () => {
    const code = await runRecordCli(['fake-quotes', '--out', 'quote.jsonl'], deps(providerWith(noAuth())));
    expect(output.stderr).toEqual([]);
    expect(code).toBe(0);
    expect(seen.authorization).toBeUndefined();
    // An explicit credential for a provider with no auth is still refused.
    expect(await runRecordCli(['fake-quotes', '--token-env', TOKEN_VARIABLE], deps(providerWith(noAuth())))).toBe(2);
  });

  it('refuses an unknown provider and names the providers of the registry', async () => {
    expect(await runRecordCli(['nope'], deps(providerWith(bearer())))).toBe(2);
    expect(output.stderr.join('\n')).toContain('The registry has: fake-quotes');
  });
});

describe('the redaction of other encodings of the credential', () => {
  /** The credential with each `%XX` in lower case, as some services write it. */
  const lowerPercent = (text: string) => encodeURIComponent(text).replace(/%[0-9A-F]{2}/g, (hex) => hex.toLowerCase());
  /** Each character as `\uXXXX`. */
  const unicodeEscaped = (text: string) => [...text].map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');

  it('replaces an echo with JSON "\\/" escapes, with lowercase percent-encoding or with \\uXXXX escapes', async () => {
    extraOf = (echo) => `,"php":"${echo.replaceAll('/', '\\/')}","link":"?k=${lowerPercent(echo)}","escaped":"${unicodeEscaped(echo)}"`;
    const code = await runRecordCli(['fake-quotes', '--out', 'quote.jsonl'], deps(providerWith(bearer())));
    expect(output.stderr).toEqual([]);
    expect(code).toBe(0);
    const text = await readFile(outFile(), 'utf8');
    expect(containsSecret(text, TOKEN)).toBe(false);
    const [line] = parseRecording(text);
    expect(JSON.parse(line?.response.body ?? '{}')).toMatchObject({
      php: `Bearer ${REDACTED}`,
      link: `?k=Bearer%20${REDACTED}`,
      escaped: `Bearer ${REDACTED}`,
    });
  });

  it('writes nothing when the service echoes the credential in an encoding that the redaction does not replace', async () => {
    // Percent-encoded two times: the redaction does not know this form, the last check decodes it.
    extraOf = (echo) => `,"twice":"${encodeURIComponent(encodeURIComponent(echo))}"`;
    const written: string[] = [];
    const code = await runRecordCli(['fake-quotes'], deps(providerWith(bearer()), { writeFile: async (file) => void written.push(file) }));
    expect(code).toBe(1);
    expect(written).toEqual([]);
    expect(output.stderr.join('\n')).toMatch(/still contains the credential: nothing is written/);
  });
});

describe('the last check before a write', () => {
  it('finds the token in each form that a URL, a form body or a JSON string can give, also mixed or two times', () => {
    expect(containsSecret(`{"t":"${TOKEN}"}`, TOKEN)).toBe(true);
    expect(containsSecret(`?key=${encodeURIComponent(TOKEN)}`, TOKEN)).toBe(true);
    expect(containsSecret(`?key=${encodeURIComponent(TOKEN).toLowerCase()}`, TOKEN.toLowerCase())).toBe(true);
    expect(containsSecret(`?${new URLSearchParams({ key: TOKEN }).toString()}`, TOKEN)).toBe(true);
    expect(containsSecret(JSON.stringify({ t: 'a"b\\c-token' }), 'a"b\\c-token')).toBe(true);
    expect(containsSecret(JSON.stringify(JSON.stringify({ t: TOKEN.replaceAll('/', '\\/') })), TOKEN)).toBe(true);
    expect(containsSecret(encodeURIComponent(encodeURIComponent(TOKEN)), TOKEN)).toBe(true);
    expect(containsSecret(`{"t":"${REDACTED}"}`, TOKEN)).toBe(false);
  });
});
