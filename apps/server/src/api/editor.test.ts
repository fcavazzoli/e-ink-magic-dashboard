import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFakeClock } from '../clock/fake-clock.js';
import { createFakeTimers } from '../clock/fake-timers.js';
import type { ServerConfig } from '../config/server-config.js';
import { createServer, type Server } from '../server.js';
import { EDITOR_CSP } from './editor-files.js';

// The editor build at `/` (card 1.28), through `createServer` with `inject` (no port). The
// Playwright E2E (`pnpm e2e`) checks in a browser that the CSP blocks an inline script.

const INDEX = '<!doctype html><html><head><script type="module" src="/assets/index-abc123.js"></script></head><body><div id="root"></div></body></html>';
const SCRIPT = 'console.log("editor");';
const FONT = Buffer.from([0x00, 0x01, 0x00, 0x00, 0x00, 0x0f]);

let dataDir: string;
let editorDir: string;
let widgetsDir: string;
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'editor-data-'));
  editorDir = await nodeFs.mkdtemp(join(tmpdir(), 'editor-dist-'));
  widgetsDir = await nodeFs.mkdtemp(join(tmpdir(), 'editor-widgets-'));
});
let open: Server[] = [];
afterEach(async () => {
  for (const server of open) await server.stop().catch(() => undefined);
  open = [];
  for (const dir of [dataDir, editorDir, widgetsDir]) await nodeFs.rm(dir, { recursive: true, force: true });
});

const writeBuild = async () => {
  await nodeFs.mkdir(join(editorDir, 'assets'));
  await nodeFs.writeFile(join(editorDir, 'index.html'), INDEX);
  await nodeFs.writeFile(join(editorDir, 'assets', 'index-abc123.js'), SCRIPT);
  await nodeFs.writeFile(join(editorDir, 'assets', 'index-abc123.css'), 'body{margin:0}');
  await nodeFs.writeFile(join(editorDir, 'assets', 'Inter-Bold-abc123.ttf'), FONT);
  // Not served: an extension that is not in the list.
  await nodeFs.writeFile(join(editorDir, 'assets', 'index-abc123.js.map.gz'), 'x');
};

const make = async (): Promise<{ server: Server; logText: () => string }> => {
  const config: ServerConfig = {
    port: 0,
    bindHost: '127.0.0.1',
    allowedHosts: ['localhost', '127.0.0.1'],
    dataDir,
    profile: 'file',
    simulateHatE: false,
    python: '/usr/bin/python3',
    hatEFast: false,
    environment: 'development',
    editorDir,
  };
  const clock = createFakeClock({ wall: '2026-12-05T10:00:00.000Z', bootId: 'boot-editor' });
  const chunks: string[] = [];
  const server = await createServer({
    config,
    clock,
    timers: createFakeTimers(clock),
    random: () => 0,
    logLevel: 'debug',
    logDestination: { write: (chunk: string) => void chunks.push(chunk) },
    widgetsDir,
  });
  open.push(server);
  return { server, logText: () => chunks.join('') };
};

const get = (server: Server, url: string, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> =>
  server.api.inject({ method: 'GET', url, headers: { host: 'localhost:8080', ...headers } });

describe('the editor at /', () => {
  it('serves index.html at / with the strict CSP of ADR-0011 and no cache', async () => {
    await writeBuild();
    const { server } = await make();
    const response = await get(server, '/');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
    const csp = response.headers['content-security-policy'];
    expect(csp).toContain("default-src 'self'; img-src 'self' data: blob:; connect-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.body).toBe(INDEX);
  });

  it('serves index.html for a route of the editor, so a reload of the route works', async () => {
    await writeBuild();
    const { server } = await make();
    const response = await get(server, '/dashboards/abc?tab=layout');
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe(INDEX);
    expect(response.headers['content-security-policy']).toBe(EDITOR_CSP);
  });

  it('serves a built file with its media type, cached for ever (the name has the hash)', async () => {
    await writeBuild();
    const { server } = await make();
    const script = await get(server, '/assets/index-abc123.js');
    expect(script.statusCode).toBe(200);
    expect(script.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(script.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(script.body).toBe(SCRIPT);
    const style = await get(server, '/assets/index-abc123.css');
    expect(style.headers['content-type']).toBe('text/css; charset=utf-8');
    // The widget fonts of the canvas (card 1.29): `font-src 'self'` of the strict CSP loads them.
    const font = await get(server, '/assets/Inter-Bold-abc123.ttf');
    expect(font.statusCode).toBe(200);
    expect(font.headers['content-type']).toBe('font/ttf');
    expect(font.rawPayload.equals(FONT)).toBe(true);
  });

  it('gives a JSON 404 for a missing file, a file type that is not served, a path outside the build and an unknown API route', async () => {
    await writeBuild();
    const { server } = await make();
    for (const url of ['/assets/old-999.js', '/assets/index-abc123.js.map.gz', '/../package.json', '/%2e%2e/%2e%2e/package.json', '/api/nothing', '/api']) {
      const response = await get(server, url);
      expect(response.statusCode, url).toBe(404);
      expect(response.json(), url).toMatchObject({ code: 'not_found' });
      expect(response.headers['content-security-policy'], url).toBeUndefined();
    }
    // A path with no extension is a route of the editor: it gets `index.html`, never a file outside the build.
    expect((await get(server, '/assets/%2e%2e/%2e%2e/etc/passwd')).body).toBe(INDEX);
  });

  it('does not count the editor files in the rate limit of the API, so many reloads still load the editor', async () => {
    await writeBuild();
    const { server } = await make();
    for (let load = 0; load < 30; load += 1) {
      expect((await get(server, '/')).statusCode).toBe(200);
      expect((await get(server, '/assets/index-abc123.js')).statusCode).toBe(200);
      expect((await get(server, '/assets/index-abc123.css')).statusCode).toBe(200);
    }
    // The API still has its limit of 60 requests per minute, also through an encoded path.
    const statuses: number[] = [];
    for (let request = 0; request < 61; request += 1) statuses.push((await get(server, request % 2 === 0 ? '/api/health' : '/%61pi/health')).statusCode);
    expect(statuses.slice(0, 60).every((status) => status !== 429)).toBe(true);
    expect(statuses[60]).toBe(429);
  });

  it('checks the Host header also for the editor (DNS rebinding)', async () => {
    await writeBuild();
    const { server } = await make();
    const response = await get(server, '/', { host: 'evil.example' });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'forbidden_host' });
  });

  it('serves only the API, with a warning, when the editor is not built', async () => {
    const { server, logText } = await make();
    const response = await get(server, '/');
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'not_found' });
    expect(logText()).toContain('the editor is not built');
    expect((await get(server, '/api/dashboards')).statusCode).toBe(200);
  });
});
