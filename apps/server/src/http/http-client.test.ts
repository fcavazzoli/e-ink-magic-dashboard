import { createServer as createPlainServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createTcpServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { createServer as createTlsServer } from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { apiKey, bearer, defineProviderManifest, noAuth, type ProviderAuth } from '@magicdashboard/sdk/manifest';
import { defineProvider, fetcher, runProvider, z, type HttpClient, type Timers } from '@magicdashboard/sdk/provider';
import { createFakeClock } from '../clock/fake-clock.js';
import { createLogger } from '../logger/logger.js';
import { HTTP_MAX_REDIRECTS, HTTP_MAX_RESPONSE_BYTES, HTTP_TIMEOUT_MS, type HttpClientOptions } from './client.js';
import { HttpClientError } from './errors.js';
import { createHttpClient } from './http-client.js';
import { createLoopbackHttpClient } from './loopback.js';
import type { ResolvedAddress, Resolver } from './resolver.js';

// Card 1.17. The fake servers listen on 127.0.0.1 and the fake resolver gives that address for
// the host of the manifest: no real DNS and no external network. Time moves only through the
// manual timers: no real wait.

const HOST = 'api.example.test';
const SECRET = 'fake-cred-7Hq2xZ91vK';

const manifestWith = (auth: ProviderAuth = noAuth(), hosts: string[] = [HOST, 'cdn.example.test']) =>
  defineProviderManifest({
    id: 'test-provider',
    name: { es: 'Prueba', en: 'Test' },
    auth,
    configSchema: z.object({}),
    hosts,
    quota: {},
    provides: [marketQuote],
  });

/** Timers that run only when the test calls `fire`. */
const manualTimers = () => {
  const pending = new Set<{ ms: number; callback: () => void }>();
  const timers: Timers = {
    after(ms, callback) {
      const timer = { ms, callback };
      pending.add(timer);
      return () => void pending.delete(timer);
    },
  };
  const fire = () => {
    for (const timer of [...pending]) {
      pending.delete(timer);
      timer.callback();
    }
  };
  return { timers, fire, delays: () => [...pending].map((timer) => timer.ms) };
};

/** A resolver that gives fixed addresses and records each call. */
const fakeResolver = (...answers: (string | string[])[]) => {
  const calls: string[] = [];
  const resolver: Resolver = async (hostname) => {
    calls.push(hostname);
    const answer = answers[Math.min(calls.length, answers.length) - 1] ?? [];
    return (Array.isArray(answer) ? answer : [answer]).map(
      (address): ResolvedAddress => ({ address, family: address.includes(':') ? 6 : 4 }),
    );
  };
  return { resolver, calls };
};

/** A real pino logger of the server that writes to memory. */
const memoryLogger = () => {
  const chunks: string[] = [];
  const logger = createLogger({
    clock: createFakeClock(),
    level: 'trace',
    destination: { write: (chunk: string) => void chunks.push(chunk) },
  });
  return { logger, output: () => chunks.join('') };
};

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

const listen = async (server: Server): Promise<number> => {
  const sockets = new Set<Socket>();
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(
    () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  );
  return (server.address() as AddressInfo).port;
};

type Handler = (req: IncomingMessage, res: ServerResponse, port: number) => void;

/** A local HTTP server. `requests` records the method, the URL and the headers of each request. */
const startServer = async (handler: Handler) => {
  const requests: { method: string; url: string; headers: IncomingMessage['headers'] }[] = [];
  const server = createPlainServer((req, res) => {
    requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    handler(req, res, port);
  });
  const port = await listen(server);
  return { port, base: `http://${HOST}:${port}`, requests };
};

const setup = (overrides: Partial<HttpClientOptions> & { loopback?: boolean } = {}) => {
  const { loopback = true, ...rest } = overrides;
  const dns = fakeResolver('127.0.0.1');
  const clock = manualTimers();
  const log = memoryLogger();
  const options: HttpClientOptions = {
    manifest: manifestWith(),
    resolver: dns.resolver,
    timers: clock.timers,
    logger: log.logger,
    ...rest,
  };
  const client: HttpClient = loopback ? createLoopbackHttpClient(options) : createHttpClient(options);
  return { client, dns, clock, log };
};

const signal = () => new AbortController().signal;

const failure = async (promise: Promise<unknown>): Promise<HttpClientError> => {
  try {
    await promise;
  } catch (error) {
    return error as HttpClientError;
  }
  throw new Error('the request did not fail');
};

/** All the text of an error that a log or a caller could see. */
const textOf = (error: unknown): string => {
  const parts: string[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null) {
    parts.push(String(current), JSON.stringify(current), (current as Error).stack ?? '');
    current = (current as Error).cause;
  }
  return parts.join('\n');
};

describe('a request to a declared host', () => {
  it('resolves with the status, the body and the headers in lowercase', async () => {
    const server = await startServer((_req, res) => {
      res.setHeader('X-Rate-Remaining', '41');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ price: 97250.5 }));
    });
    const { client, dns } = setup();
    const response = await client.request(`${server.base}/v3/price`, { query: { ids: 'bitcoin', n: 2 }, signal: signal() });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ price: 97250.5 });
    expect(response.headers['x-rate-remaining']).toBe('41');
    expect(server.requests[0]?.url).toBe('/v3/price?ids=bitcoin&n=2');
    // The connection went to the address of the resolver; Host is still the host name.
    expect(dns.calls).toEqual([HOST]);
    expect(server.requests[0]?.headers.host).toBe(`${HOST}:${server.port}`);
  });

  it('resolves with an error status too (the SDK maps it, not the client)', async () => {
    const server = await startServer((_req, res) => {
      res.statusCode = 503;
      res.end('down');
    });
    const { client } = setup();
    const response = await client.request(`${server.base}/`, { signal: signal() });
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('down');
  });

  it('a body that is not JSON fails json() with the code schema', async () => {
    const server = await startServer((_req, res) => res.end('<html>'));
    const { client } = setup();
    const response = await client.request(`${server.base}/`, { signal: signal() });
    await expect(response.json()).rejects.toMatchObject({ code: 'schema' });
  });

  it('bytes() gives the body unchanged, also bytes that are not UTF-8 (an image, card 1.20)', async () => {
    const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0x80]);
    const server = await startServer((_req, res) => res.end(binary));
    const { client } = setup();
    const response = await client.request(`${server.base}/logo.png`, { signal: signal() });
    expect([...(await response.bytes())]).toEqual([...binary]);
  });

  it('asks for no compression, so the limit counts the real body', async () => {
    const server = await startServer((_req, res) => res.end('ok'));
    const { client } = setup();
    await client.request(`${server.base}/`, { headers: { 'Accept-Encoding': 'gzip', Host: 'evil.test' }, signal: signal() });
    expect(server.requests[0]?.headers['accept-encoding']).toBe('identity');
    expect(server.requests[0]?.headers.host).toBe(`${HOST}:${server.port}`);
  });
});

describe('the host allowlist and the URL', () => {
  it('a host that the manifest does not declare fails before DNS and before a connection', async () => {
    const server = await startServer((_req, res) => res.end('ok'));
    const { client, dns } = setup({ resolver: fakeResolver('127.0.0.1').resolver });
    const error = await failure(client.request(`http://other.example.test:${server.port}/`, { signal: signal() }));
    expect(error).toBeInstanceOf(HttpClientError);
    expect(error.reason).toBe('host_not_allowed');
    expect(error.code).toBe('unknown');
    expect(dns.calls).toEqual([]);
    expect(server.requests).toEqual([]);
  });

  it.each([
    ['an IP address', 'https://127.0.0.1/', 'host_not_allowed'],
    ['a sub-domain of a declared host', `https://x.${HOST}/`, 'host_not_allowed'],
    ['a trailing dot', `https://${HOST}./`, 'host_not_allowed'],
    ['http: in production', `http://${HOST}/`, 'url'],
    ['a port in production', `https://${HOST}:8443/`, 'url'],
    ['a user name and a password', `https://user:pw@${HOST}/`, 'url'],
    ['a URL that does not parse', 'not a url', 'url'],
    ['another scheme', `ftp://${HOST}/`, 'url'],
  ])('the production client rejects %s', async (_name, url, reason) => {
    const { client, dns } = setup({ loopback: false });
    const error = await failure(client.request(url, { signal: signal() }));
    expect(error.reason).toBe(reason);
    expect(dns.calls).toEqual([]);
  });
});

describe('loopback cannot be turned on outside tests', () => {
  it('the server entry does not export the loopback client or the internal factory', async () => {
    const entry: Record<string, unknown> = await import('../index.js');
    expect(entry['createHttpClient']).toBeTypeOf('function');
    expect(entry['createLoopbackHttpClient']).toBeUndefined();
    expect(entry['makeHttpClient']).toBeUndefined();
  });

  it('an extra option on the production client does not permit loopback', async () => {
    const server = await startServer((_req, res) => res.end('ok'));
    const extra = createHttpClient({
      manifest: manifestWith(),
      resolver: fakeResolver('127.0.0.1').resolver,
      timers: manualTimers().timers,
      logger: memoryLogger().logger,
      ...({ loopback: true, allowLoopback: true } as object),
    });
    const error = await failure(extra.request(`https://${HOST}/`, { signal: signal() }));
    expect(error.reason).toBe('blocked_address');
    expect(server.requests).toEqual([]);
  });
});

describe('an IP address as the host', () => {
  it.each([['127.0.0.1'], ['[::1]']])('fails for %s also when a hand-made manifest declares it', async (host) => {
    const server = await startServer((_req, res) => res.end('ok'));
    const manifest = { ...manifestWith(), hosts: ['127.0.0.1', '[::1]', '::1'] };
    const { client, dns } = setup({ manifest });
    const error = await failure(client.request(`http://${host}:${server.port}/`, { signal: signal() }));
    expect(error.reason).toBe('host_not_allowed');
    expect(dns.calls).toEqual([]);
    expect(server.requests).toEqual([]);
  });
});

describe('the address of the connection (no TOCTOU)', () => {
  it.each([['127.0.0.1'], ['10.0.0.1'], ['::1'], ['169.254.169.254'], ['fd00::1'], ['::ffff:10.0.0.1']])(
    'the production client fails when the resolver gives %s',
    async (address) => {
      const dns = fakeResolver(address);
      const { client } = setup({ loopback: false, resolver: dns.resolver });
      const error = await failure(client.request(`https://${HOST}/v3/price`, { signal: signal() }));
      expect(error.reason).toBe('blocked_address');
      expect(error.code).toBe('network');
      expect(dns.calls).toEqual([HOST]);
    },
  );

  it('the test-only loopback client still fails for a private address', async () => {
    const { client } = setup({ resolver: fakeResolver('10.0.0.1').resolver });
    expect((await failure(client.request(`http://${HOST}:1/`, { signal: signal() }))).reason).toBe('blocked_address');
  });

  it('fails when one of the resolved addresses is blocked', async () => {
    const server = await startServer((_req, res) => res.end('ok'));
    const { client } = setup({ resolver: fakeResolver(['127.0.0.1', '10.0.0.1']).resolver });
    expect((await failure(client.request(`${server.base}/`, { signal: signal() }))).reason).toBe('blocked_address');
    expect(server.requests).toEqual([]);
  });

  it('a resolver failure and an empty answer fail with dns', async () => {
    const broken: Resolver = async () => {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${HOST}`), { code: 'ENOTFOUND' });
    };
    const first = await failure(setup({ resolver: broken }).client.request(`http://${HOST}:1/`, { signal: signal() }));
    expect([first.reason, first.code, first.systemCode]).toEqual(['dns', 'network', 'ENOTFOUND']);
    const empty = await failure(setup({ resolver: fakeResolver([]).resolver }).client.request(`http://${HOST}:1/`, { signal: signal() }));
    expect(empty.reason).toBe('dns');
  });

  it('TLS connects to the validated address with the host name as SNI', async () => {
    const serverNames: string[] = [];
    // No certificate: the handshake fails after the server reads the SNI of the client.
    const server = createTlsServer({
      SNICallback: (name, callback) => {
        serverNames.push(name);
        callback(new Error('no certificate in the test'), undefined);
      },
    });
    const port = await listen(server);
    const { client, dns } = setup();
    const error = await failure(client.request(`https://${HOST}:${port}/v3/price`, { signal: signal() }));
    expect(error.reason).toBe('connection');
    expect(dns.calls).toEqual([HOST]);
    expect(serverNames).toEqual([HOST]);
  });

  it('a refused connection fails with network', async () => {
    const tcp = createTcpServer();
    const port = await listen(tcp);
    await new Promise<void>((resolve) => tcp.close(() => resolve()));
    const error = await failure(setup().client.request(`http://${HOST}:${port}/`, { signal: signal() }));
    expect([error.reason, error.code, error.systemCode]).toEqual(['connection', 'network', 'ECONNREFUSED']);
  });
});

describe('redirects', () => {
  /** /r/<n> redirects to /r/<n-1>; /r/0 answers. */
  const chain = () =>
    startServer((req, res) => {
      const n = Number(req.url?.split('/')[2]);
      if (n > 0) {
        res.writeHead(302, { location: `/r/${n - 1}` });
        res.end();
      } else {
        res.end('final');
      }
    });

  it(`follows up to ${HTTP_MAX_REDIRECTS} redirects`, async () => {
    const server = await chain();
    const response = await setup().client.request(`${server.base}/r/${HTTP_MAX_REDIRECTS}`, { signal: signal() });
    expect(await response.text()).toBe('final');
    expect(server.requests).toHaveLength(HTTP_MAX_REDIRECTS + 1);
  });

  it('the fourth redirect fails, and its target is not requested', async () => {
    const server = await chain();
    const error = await failure(setup().client.request(`${server.base}/r/${HTTP_MAX_REDIRECTS + 1}`, { signal: signal() }));
    expect([error.reason, error.code]).toEqual(['redirect_limit', 'upstream']);
    expect(server.requests.map((request) => request.url)).toEqual(['/r/4', '/r/3', '/r/2', '/r/1']);
  });

  it.each([
    ['an undeclared host', (port: number) => `http://evil.test:${port}/`],
    ['another declared host', (port: number) => `http://cdn.example.test:${port}/`],
    ['a private IP address', () => 'http://10.0.0.1/'],
    ['the loopback IP address', (port: number) => `http://127.0.0.1:${port}/`],
    ['the link-local metadata address', () => 'http://169.254.169.254/latest/meta-data/'],
    ['a unique-local IPv6 address', () => 'http://[fd00::1]/'],
    ['an IPv4-mapped IPv6 address', () => 'http://[::ffff:10.0.0.1]/'],
    ['another port', (port: number) => `http://${HOST}:${port + 1}/`],
    ['another scheme', (port: number) => `https://${HOST}:${port}/`],
  ])('a redirect to %s fails', async (_name, location) => {
    const server = await startServer((_req, res, port) => {
      res.writeHead(301, { location: location(port) });
      res.end();
    });
    const { client, dns } = setup();
    const error = await failure(client.request(`${server.base}/start`, { signal: signal() }));
    expect([error.reason, error.code]).toEqual(['redirect_host', 'upstream']);
    expect(server.requests).toHaveLength(1);
    expect(dns.calls).toEqual([HOST]);
  });

  it('each redirect resolves the host again and checks the address (DNS rebinding)', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(307, { location: '/next' });
      res.end();
    });
    const dns = fakeResolver('127.0.0.1', '10.0.0.1');
    const error = await failure(setup({ resolver: dns.resolver }).client.request(`${server.base}/`, { signal: signal() }));
    expect(error.reason).toBe('blocked_address');
    expect(dns.calls).toEqual([HOST, HOST]);
    expect(server.requests).toHaveLength(1);
  });

  it('a 303 after a POST continues with a GET and no body', async () => {
    const server = await startServer((req, res) => {
      if (req.url === '/form') {
        res.writeHead(303, { location: '/done' });
        res.end();
      } else {
        res.end(req.method);
      }
    });
    const response = await setup().client.request(`${server.base}/form`, { method: 'POST', body: '{"a":1}', signal: signal() });
    expect(await response.text()).toBe('GET');
    expect(server.requests.map((request) => `${request.method} ${request.url}`)).toEqual(['POST /form', 'GET /done']);
  });

  it('the GET after a 303 has no body headers, and keeps the other provider headers', async () => {
    const server = await startServer((req, res) => {
      if (req.url === '/form') {
        res.writeHead(303, { location: '/done' });
        res.end();
      } else {
        res.end('ok');
      }
    });
    await setup().client.request(`${server.base}/form`, {
      method: 'POST',
      body: '{"a":1}',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      signal: signal(),
    });
    const [post, get] = server.requests;
    expect(post?.headers['content-type']).toBe('application/json');
    expect(get?.headers['content-type']).toBeUndefined();
    expect(get?.headers['content-length']).toBeUndefined();
    expect(get?.headers.accept).toBe('application/json');
  });

  it('a 307 after a POST keeps the method, the body and its headers', async () => {
    const bodies: string[] = [];
    const server = await startServer((req, res) => {
      let text = '';
      req.on('data', (chunk: Buffer) => (text += chunk.toString()));
      req.on('end', () => {
        bodies.push(text);
        if (req.url === '/form') {
          res.writeHead(307, { location: '/done' });
          res.end();
        } else {
          res.end('ok');
        }
      });
    });
    await setup().client.request(`${server.base}/form`, {
      method: 'POST',
      body: '{"a":1}',
      headers: { 'Content-Type': 'application/json' },
      signal: signal(),
    });
    expect(server.requests.map((request) => `${request.method} ${request.headers['content-type']}`)).toEqual([
      'POST application/json',
      'POST application/json',
    ]);
    expect(bodies).toEqual(['{"a":1}', '{"a":1}']);
  });
});

describe('the query of the URL', () => {
  it('the query that the provider wrote is sent with the same bytes, and the query option is added after it', async () => {
    const server = await startServer((_req, res) => res.end('ok'));
    await setup().client.request(`${server.base}/s?q=a%20b&ids=x,y&t=a+b`, { query: { page: 2, name: 'a b&c' }, signal: signal() });
    expect(server.requests[0]?.url).toBe('/s?q=a%20b&ids=x,y&t=a+b&page=2&name=a%20b%26c');
  });

  it('an apiKey in the query keeps the bytes of the other parameters', async () => {
    const server = await startServer((_req, res) => res.end('ok'));
    const { client } = setup({ manifest: manifestWith(apiKey({ in: 'query', name: 'key' })), credential: SECRET });
    await client.request(`${server.base}/s?ids=x,y&key=other&q=a%20b&key=again`, { signal: signal() });
    expect(server.requests[0]?.url).toBe(`/s?ids=x,y&key=${SECRET}&q=a%20b`);
  });
});

describe('the response size limit', () => {
  it('a body of exactly the limit passes', async () => {
    const server = await startServer((_req, res) => res.end(Buffer.alloc(HTTP_MAX_RESPONSE_BYTES, 'a')));
    const response = await setup().client.request(`${server.base}/`, { signal: signal() });
    expect((await response.text()).length).toBe(HTTP_MAX_RESPONSE_BYTES);
  });

  it('a Content-Length over the limit fails', async () => {
    const server = await startServer((_req, res) => res.end(Buffer.alloc(HTTP_MAX_RESPONSE_BYTES + 1, 'a')));
    const error = await failure(setup().client.request(`${server.base}/`, { signal: signal() }));
    expect([error.reason, error.code]).toEqual(['too_large', 'upstream']);
  });

  it('a chunked body with no Content-Length fails when the counted bytes pass the limit', async () => {
    const server = await startServer((_req, res) => {
      const chunk = Buffer.alloc(256 * 1024, 'a');
      for (let i = 0; i < 9; i += 1) res.write(chunk);
      res.end();
    });
    const error = await failure(setup().client.request(`${server.base}/`, { signal: signal() }));
    expect(error.reason).toBe('too_large');
  });

  it('a body that ends with the connection, with no length, fails when it passes the limit', async () => {
    // A raw HTTP/1.0 response: no Content-Length and no chunks; the body ends when the socket closes.
    const tcp = createTcpServer((socket) => {
      socket.once('data', () => {
        socket.write('HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\n\r\n');
        socket.end(Buffer.alloc(HTTP_MAX_RESPONSE_BYTES + 10, 'a'));
      });
    });
    const port = await listen(tcp);
    const error = await failure(setup().client.request(`http://${HOST}:${port}/`, { signal: signal() }));
    expect(error.reason).toBe('too_large');
  });
});

describe('a Content-Length that lies', () => {
  it('a body longer than its Content-Length gives the provider no more than the declared bytes', async () => {
    const tcp = createTcpServer((socket) => {
      socket.once('data', () => {
        socket.write('HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n');
        socket.end(Buffer.alloc(HTTP_MAX_RESPONSE_BYTES + 10, 'a'));
      });
    });
    const port = await listen(tcp);
    const outcome = await setup()
      .client.request(`http://${HOST}:${port}/`, { signal: signal() })
      .then(
        async (response) => (await response.text()).length,
        (error: unknown) => error,
      );
    if (typeof outcome === 'number') expect(outcome).toBeLessThanOrEqual(10);
    else expect(outcome).toBeInstanceOf(HttpClientError);
  });
});

describe('the deadline and the abort signal', () => {
  /** A server that never answers; `arrived` resolves when the request is at the server. */
  const silentServer = async () => {
    let arrived = () => {};
    const atServer = new Promise<void>((resolve) => (arrived = resolve));
    const server = await startServer(() => arrived());
    return { server, atServer };
  };

  it(`a request with no response in ${HTTP_TIMEOUT_MS} ms fails with timeout`, async () => {
    const { server, atServer } = await silentServer();
    const { client, clock } = setup();
    const pending = failure(client.request(`${server.base}/`, { signal: signal() }));
    expect(clock.delays()).toEqual([HTTP_TIMEOUT_MS]);
    await atServer;
    clock.fire();
    const error = await pending;
    expect([error.reason, error.code]).toEqual(['timeout', 'timeout']);
  });

  it('the deadline also covers DNS', async () => {
    const stuck: Resolver = () => new Promise(() => {});
    const { client, clock } = setup({ resolver: stuck });
    const pending = failure(client.request(`http://${HOST}:1/`, { signal: signal() }));
    await new Promise<void>((resolve) => setImmediate(resolve));
    clock.fire();
    expect((await pending).reason).toBe('timeout');
  });

  it('the deadline also covers a body that stops in the middle', async () => {
    let arrived = () => {};
    const atServer = new Promise<void>((resolve) => (arrived = resolve));
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-length': '100' });
      res.write('only part of the body');
      arrived();
    });
    const { client, clock } = setup();
    const pending = failure(client.request(`${server.base}/`, { signal: signal() }));
    await atServer;
    clock.fire();
    expect((await pending).reason).toBe('timeout');
  });

  it('the abort signal of the runner rejects with its reason', async () => {
    const { server, atServer } = await silentServer();
    const controller = new AbortController();
    const pending = failure(setup().client.request(`${server.base}/`, { signal: controller.signal }));
    await atServer;
    const reason = new Error('runner timeout');
    controller.abort(reason);
    expect(await pending).toBe(reason);
  });

  it('the deadline stops after a response', async () => {
    const server = await startServer((_req, res) => res.end('ok'));
    const { client, clock } = setup();
    await client.request(`${server.base}/`, { signal: signal() });
    expect(clock.delays()).toEqual([]);
  });
});

describe('the credential', () => {
  const echo = () => startServer((_req, res) => res.end('ok'));

  it('an apiKey in a header goes in that header, and the provider cannot replace it', async () => {
    const server = await echo();
    const { client } = setup({ manifest: manifestWith(apiKey({ in: 'header', name: 'X-Api-Key' })), credential: SECRET });
    await client.request(`${server.base}/`, { headers: { 'x-api-key': 'other' }, signal: signal() });
    expect(server.requests[0]?.headers['x-api-key']).toBe(SECRET);
  });

  it('an apiKey in the query goes in the query of each request, also after a redirect', async () => {
    const server = await startServer((req, res) => {
      if (req.url?.startsWith('/a')) {
        res.writeHead(302, { location: '/b' });
        res.end();
      } else {
        res.end('ok');
      }
    });
    const { client } = setup({ manifest: manifestWith(apiKey({ in: 'query', name: 'key' })), credential: SECRET });
    await client.request(`${server.base}/a`, { query: { key: 'other', q: 1 }, signal: signal() });
    expect(server.requests.map((request) => request.url)).toEqual([`/a?key=${SECRET}&q=1`, `/b?key=${SECRET}`]);
  });

  it.each(['Content-Length', 'Transfer-Encoding', 'Host', 'Connection'])(
    'an apiKey header named %s is rejected when the client is made, before any request',
    (name) => {
      expect(() => setup({ manifest: manifestWith(apiKey({ in: 'header', name })), credential: SECRET })).toThrow(RangeError);
    },
  );

  it('bearer goes in Authorization', async () => {
    const server = await echo();
    const { client } = setup({ manifest: manifestWith(bearer()), credential: SECRET });
    await client.request(`${server.base}/`, { headers: { Authorization: 'Bearer other' }, signal: signal() });
    expect(server.requests[0]?.headers.authorization).toBe(`Bearer ${SECRET}`);
  });

  it('a mandatory credential that is missing fails with auth, with no request', async () => {
    const server = await echo();
    const { client, dns } = setup({ manifest: manifestWith(bearer()) });
    const error = await failure(client.request(`${server.base}/`, { signal: signal() }));
    expect([error.reason, error.code]).toEqual(['credential_missing', 'auth']);
    expect(dns.calls).toEqual([]);
    expect(server.requests).toEqual([]);
  });

  it('an optional credential that is missing sends the request with no credential', async () => {
    const server = await echo();
    const { client } = setup({ manifest: manifestWith(apiKey({ in: 'header', name: 'x-cg-demo-api-key', optional: true })) });
    await client.request(`${server.base}/`, { signal: signal() });
    expect(server.requests[0]?.headers['x-cg-demo-api-key']).toBeUndefined();
  });

  it('a credential that Node rejects (a line break in a header) fails with no Node error text', async () => {
    const server = await echo();
    const bad = `${SECRET}\r\nX-Injected: 1`;
    const { client, log } = setup({ manifest: manifestWith(apiKey({ in: 'header', name: 'x-api-key' })), credential: bad });
    const error = await failure(client.request(`${server.base}/`, { signal: signal() }));
    expect([error.reason, error.code]).toEqual(['request', 'unknown']);
    expect(textOf(error)).not.toContain(SECRET);
    expect(log.output()).not.toContain(SECRET);
    expect(server.requests).toEqual([]);
  });

  it.each([
    ['header', apiKey({ in: 'header', name: 'x-api-key' })],
    ['query', apiKey({ in: 'query', name: 'appid' })],
    ['bearer', bearer()],
  ])('the credential (%s) is not in the errors or in the log lines', async (_name, auth) => {
    const big = await startServer((_req, res) => res.end(Buffer.alloc(HTTP_MAX_RESPONSE_BYTES + 1, 'a')));
    const loop = await startServer((_req, res) => {
      res.writeHead(302, { location: '/again' });
      res.end();
    });
    const ok = await startServer((_req, res) => res.end('ok'));
    const silent = await startServer(() => {});
    const { client, log, clock } = setup({ manifest: manifestWith(auth), credential: SECRET });
    const errors: unknown[] = [];
    const attempt = async (url: string) => {
      try {
        await client.request(url, { signal: signal() });
      } catch (error) {
        errors.push(error);
      }
    };
    await attempt(`${ok.base}/ok?x=1`);
    await attempt(`${big.base}/big`);
    await attempt(`${loop.base}/loop`);
    await attempt(`http://other.example.test:${ok.port}/`);
    const timedOut = attempt(`${silent.base}/silent`);
    while (silent.requests.length === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    clock.fire();
    await timedOut;
    const blocked = setup({ manifest: manifestWith(auth), credential: SECRET, resolver: fakeResolver('10.0.0.1').resolver });
    try {
      await blocked.client.request(`http://${HOST}:1/`, { signal: signal() });
    } catch (error) {
      errors.push(error);
    }

    expect(errors.map((error) => (error as HttpClientError).reason)).toEqual([
      'too_large',
      'redirect_limit',
      'host_not_allowed',
      'timeout',
      'blocked_address',
    ]);
    // The servers did get the credential: the test checks a real request.
    expect(JSON.stringify(ok.requests)).toContain(SECRET);
    for (const error of errors) expect(textOf(error)).not.toContain(SECRET);
    const output = log.output() + blocked.log.output();
    expect(output).toContain('provider http response');
    expect(output).toContain('provider http request failed');
    expect(output).not.toContain(SECRET);
  });
});

describe('with the SDK runner', () => {
  /** A provider that reads the price at `base`. */
  const providerFor = (base: string) =>
    defineProvider(manifestWith(), {
      fetch: {
        [marketQuote.id]: fetcher(marketQuote, async ({ query, http }) => {
          const res = await http.get(`${base}/price`, { query: { symbol: query.symbol } });
          const body = (await res.json()) as { price: number };
          return { symbol: query.symbol, price: body.price, currency: query.currency, change: {} };
        }),
      },
    });

  const run = (base: string, client: HttpClient, timers: Timers) =>
    runProvider(providerFor(base), marketQuote, { query: { symbol: 'BTC' }, config: {}, http: client, timers });

  it('the provider gets the data of a declared host', async () => {
    const server = await startServer((_req, res) => res.end(JSON.stringify({ price: 97250.5 })));
    const { client, clock } = setup();
    expect(await run(server.base, client, clock.timers)).toEqual({
      ok: true,
      data: { symbol: 'BTC', price: 97250.5, currency: 'USD', change: {} },
    });
  });

  it('a response over the limit is an upstream SlotError, and the provider never sees it', async () => {
    const server = await startServer((_req, res) => res.end(Buffer.alloc(HTTP_MAX_RESPONSE_BYTES + 1, '9')));
    const { client, clock } = setup();
    const result = await run(server.base, client, clock.timers);
    expect(result).toEqual({ ok: false, error: expect.objectContaining({ code: 'upstream' }) });
  });

  it('an undeclared host is an unknown SlotError', async () => {
    const { client, clock } = setup();
    expect(await run('http://other.example.test:1', client, clock.timers)).toEqual({ ok: false, error: expect.objectContaining({ code: 'unknown' }) });
  });
});
