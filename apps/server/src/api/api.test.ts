import * as nodeFs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { marketQuote } from '@magicdashboard/capabilities';
import { resvgRasterize } from '@magicdashboard/renderer/resvg';
import type { HttpClient } from '@magicdashboard/sdk/provider';
import type { CapabilityId, DomainEvent, ProviderId } from '@magicdashboard/types';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { decode, encode } from 'fast-png';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFakeClock, type FakeClock } from '../clock/fake-clock.js';
import { createFakeTimers, type FakeTimers } from '../clock/fake-timers.js';
import type { ServerConfig } from '../config/server-config.js';
import { openImageCache } from '../images/image-cache.js';
import { FRAME_FILE, createServer, type Server } from '../server.js';
import { WELCOME_DASHBOARD_ID } from '../system/welcome-dashboard.js';
import { API_BODY_LIMIT } from './app.js';
import { API_RATE_LIMIT, API_RATE_WINDOW_MS } from './rate-limit.js';

// The HTTP API of card 1.25, through `createServer` with a fake clock and `inject` (no port).
// The store starts empty, so the server makes the welcome dashboard (card 1.27): it is the first
// dashboard of each test.

const S = 1000;
const WALL = '2026-12-05T10:00:00.000Z';
const HOST = 'localhost:8080';
const ORIGIN = 'http://localhost:5173';

let dataDir: string;
let widgetsDir: string;
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'api-data-'));
  widgetsDir = await nodeFs.mkdtemp(join(tmpdir(), 'api-widgets-'));
});
afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
  await nodeFs.rm(widgetsDir, { recursive: true, force: true });
});

const configOf = (options: { simulateHatE?: boolean } = {}): ServerConfig => ({
  port: 0,
  bindHost: '127.0.0.1',
  allowedHosts: ['localhost', '127.0.0.1'],
  dataDir,
  profile: 'file',
  simulateHatE: options.simulateHatE ?? false,
  python: '/usr/bin/python3',
  hatEFast: false,
  environment: 'development',
});

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The body of a new dashboard: one `price` widget, without `instanceId` (the server makes it). */
const newBoard = (name = 'Prices', symbol = 'BTC') => ({
  name,
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [
    {
      widgetType: 'price',
      widgetVersion: 1,
      layout: { x: 40, y: 40, w: 480, h: 240, zIndex: 0 },
      config: { changeWindow: '24h' },
      bindings: { quote: { providerId: 'mock:market.quote', query: { symbol, currency: 'USD' } } },
    },
  ],
});

type Harness = { server: Server; clock: FakeClock; timers: FakeTimers; logText: () => string };

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const flush = async (server: Server) => {
  for (let round = 0; round < 4; round += 1) {
    await tick();
    await server.scheduler.settled();
    await server.coordinator.settled();
    await server.settings.settled();
  }
};

let open: Server[] = [];
afterEach(async () => {
  for (const server of open) await server.stop().catch(() => undefined);
  open = [];
});

const make = async (options: { start?: boolean; simulateHatE?: boolean } = {}): Promise<Harness> => {
  const clock = createFakeClock({ wall: WALL, bootId: 'boot-api' });
  const timers = createFakeTimers(clock);
  const chunks: string[] = [];
  const server = await createServer({
    config: configOf({ simulateHatE: options.simulateHatE ?? false }),
    clock,
    timers,
    random: () => 0,
    logLevel: 'debug',
    logDestination: { write: (chunk: string) => void chunks.push(chunk) },
    widgetsDir,
  });
  open.push(server);
  if (options.start !== false) {
    await server.start();
    await flush(server);
  }
  return { server, clock, timers, logText: () => chunks.join('') };
};

/** A request as the editor sends it: an allowed `Host`, the `Origin` of the editor, JSON. */
const call = (server: Server, method: NonNullable<InjectOptions['method']>, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> =>
  server.api.inject({
    method,
    url,
    headers: { host: HOST, origin: ORIGIN, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });

/** The ids of the saved dashboards. */
const savedIds = (server: Server) => server.store.dashboards.list().map((dashboard) => dashboard.id as string);

const create = async (server: Server, body: unknown = newBoard()) => {
  const response = await call(server, 'POST', '/api/dashboards', body);
  expect(response.statusCode).toBe(201);
  return response.json() as { id: string; updatedAt: string; widgets: { instanceId: string }[] };
};

describe('GET /api/health', () => {
  it('responds OK only after the start (the migration ran before), and 503 before', async () => {
    const h = await make({ start: false });
    const before = await call(h.server, 'GET', '/api/health');
    expect(before.statusCode).toBe(503);
    expect(before.json()).toMatchObject({ status: 'starting', areas: { server: { status: 'starting' }, display: { status: 'starting', state: 'BOOTING' } } });
    await h.server.start();
    const after = await call(h.server, 'GET', '/api/health');
    expect(after.statusCode).toBe(200);
    // The liveness shape of update.sh and of the artifact check stays (card 2.14).
    expect(after.json()).toMatchObject({ status: 'ok' });
  });

  it('shows a separate status for each area, the last update of each slot and the render and refresh metrics (card 2.14)', async () => {
    let online = true;
    const clock = createFakeClock({ wall: WALL, bootId: 'boot-health' });
    const timers = createFakeTimers(clock);
    const server = await createServer({ config: configOf(), clock, timers, random: () => 0, logLevel: 'silent', widgetsDir, network: { isOnline: () => online } });
    open.push(server);
    await server.start();
    await flush(server);
    // The coalescing window of the first refresh (10 s), then the render and the present.
    for (let second = 0; second < 15; second += 1) {
      timers.advance(S);
      await flush(server);
    }
    const response = await call(server, 'GET', '/api/health');
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      status: string;
      areas: Record<string, { status: string }>;
      slots: { key: string; status: string; lastUpdateAt: string | null }[];
      metrics: { render: { count: number; failures: number }; refresh: { count: number; failures: number }; displayFailures: Record<string, number> };
    };
    expect(body.status).toBe('ok');
    expect(Object.keys(body.areas).sort()).toEqual(['display', 'network', 'providers', 'server']);
    expect(body.areas['network']?.status).toBe('ok');
    expect(body.areas['display']).toMatchObject({ status: 'ok', state: 'IDLE', lastRefresh: { ok: true, reason: null } });
    // The welcome dashboard has slots (the system provider): each one ok, with its last update.
    expect(body.slots.length).toBeGreaterThan(0);
    for (const slot of body.slots) expect(slot).toMatchObject({ status: 'ok', lastUpdateAt: WALL });
    expect(body.metrics.render).toMatchObject({ count: 1, failures: 0 });
    expect(body.metrics.refresh).toMatchObject({ count: 1, failures: 0 });
    expect(body.metrics.displayFailures).toEqual({ busy: 0, spi: 0, other: 0, sleep: 0 });

    // An offline network shows in its area; the liveness stays 200.
    online = false;
    const offline = await call(server, 'GET', '/api/health');
    expect(offline.statusCode).toBe(200);
    expect(offline.json()).toMatchObject({ status: 'ok', areas: { network: { status: 'down', online: false } } });
  });
});

describe('dashboards', () => {
  it('a POST saves the dashboard with server ids, and it is in the list and at the end of the order', async () => {
    const h = await make();
    const created = await create(h.server);
    // UUID v4 (`crypto.randomUUID`), card 1.29.
    expect(created.id).toMatch(UUID_V4);
    expect(created.widgets[0]?.instanceId).toMatch(UUID_V4);
    expect(created).toMatchObject({ schemaVersion: 1, updatedAt: WALL });

    const list = (await call(h.server, 'GET', '/api/dashboards')).json() as { dashboards: { id: string }[]; order: string[] };
    expect(list.dashboards.map((dashboard) => dashboard.id)).toEqual([WELCOME_DASHBOARD_ID, created.id]);
    expect(list.order).toEqual([WELCOME_DASHBOARD_ID, created.id]);
    expect((await call(h.server, 'GET', `/api/dashboards/${created.id}`)).json()).toEqual(created);
  });

  it('each save gives a new updatedAt, also in the same millisecond or after the wall clock moved back', async () => {
    const h = await make();
    const created = await create(h.server);
    const first = (await call(h.server, 'PUT', `/api/dashboards/${created.id}`, newBoard('First'))).json() as { updatedAt: string };
    h.clock.advanceWall(-60 * 60 * S);
    const second = (await call(h.server, 'PUT', `/api/dashboards/${created.id}`, newBoard('Second'))).json() as { updatedAt: string };
    expect(new Set([created.updatedAt, first.updatedAt, second.updatedAt]).size).toBe(3);
    expect(Date.parse(second.updatedAt)).toBeGreaterThan(Date.parse(first.updatedAt));
  });

  it('an invalid payload gets 400 and nothing is persisted', async () => {
    const h = await make();
    const bad = { ...newBoard(), canvas: { width: 1024, height: 480, background: 'bg' } };
    const response = await call(h.server, 'POST', '/api/dashboards', bad);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'invalid_dashboard', issues: [{ path: ['canvas', 'width'] }] });
    expect(savedIds(h.server)).toEqual([WELCOME_DASHBOARD_ID]);
    const file = JSON.parse(await nodeFs.readFile(join(dataDir, 'dashboards.json'), 'utf8')) as { dashboards: { id: string }[] };
    expect(file.dashboards.map((dashboard) => dashboard.id)).toEqual([WELCOME_DASHBOARD_ID]);
  });

  it('a widget that the registry rejects (size too large) gets 400 with the field, and nothing changes', async () => {
    const h = await make();
    const created = await create(h.server);
    const changed = newBoard('Changed');
    changed.widgets[0]!.layout.w = 801;
    const response = await call(h.server, 'PUT', `/api/dashboards/${created.id}`, changed);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ code: 'size', path: ['widgets', 0, 'layout', 'w'] })]) });
    expect(h.server.store.dashboards.get(created.id as never)?.name).toBe('Prices');
  });

  it('a repeated instanceId inside a dashboard gets 400 and nothing is persisted', async () => {
    const h = await make();
    const created = await create(h.server);
    const id = created.widgets[0]!.instanceId;
    const twice = newBoard();
    const widget = { ...twice.widgets[0]!, instanceId: id };
    const response = await call(h.server, 'PUT', `/api/dashboards/${created.id}`, { ...twice, widgets: [widget, { ...widget, layout: { ...widget.layout, x: 300 } }] });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ issues: [{ path: ['widgets', 1, 'instanceId'] }] });
    expect(h.server.store.dashboards.get(created.id as never)?.widgets).toHaveLength(1);
  });

  it('a PUT keeps the instanceId that the body gives and makes one for a new instance', async () => {
    const h = await make();
    const created = await create(h.server);
    const kept = created.widgets[0]!.instanceId;
    const body = newBoard('Two');
    const response = await call(h.server, 'PUT', `/api/dashboards/${created.id}`, {
      ...body,
      widgets: [{ ...body.widgets[0]!, instanceId: kept }, { ...body.widgets[0]!, layout: { x: 40, y: 300, w: 320, h: 160, zIndex: 0 } }],
    });
    expect(response.statusCode).toBe(200);
    const ids = (response.json() as { widgets: { instanceId: string }[] }).widgets.map((widget) => widget.instanceId);
    expect(ids[0]).toBe(kept);
    expect(ids[1]).not.toBe(kept);
    expect(ids[1]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a DELETE removes the dashboard; a second DELETE and a GET give 404', async () => {
    const h = await make();
    const created = await create(h.server);
    expect((await call(h.server, 'DELETE', `/api/dashboards/${created.id}`)).statusCode).toBe(204);
    expect((await call(h.server, 'DELETE', `/api/dashboards/${created.id}`)).statusCode).toBe(404);
    expect((await call(h.server, 'GET', `/api/dashboards/${created.id}`)).statusCode).toBe(404);
    expect(h.server.settings.get().dashboardOrder).toEqual([WELCOME_DASHBOARD_ID]);
  });

  it('after a PUT the bus (and so the SSE) gets dashboard.changed with the id', async () => {
    const h = await make();
    const created = await create(h.server);
    const events: DomainEvent[] = [];
    h.server.bus.subscribe('dashboard.changed', (event) => void events.push(event));
    expect((await call(h.server, 'PUT', `/api/dashboards/${created.id}`, newBoard('Renamed'))).statusCode).toBe(200);
    await flush(h.server);
    expect(events).toEqual([{ type: 'dashboard.changed', id: created.id }]);
  });

  it('POST /api/dashboards/:id/activate emits the command dashboard.activate', async () => {
    const h = await make();
    const first = await create(h.server);
    const second = await create(h.server, newBoard('Second'));
    const issued: DomainEvent[] = [];
    h.server.bus.subscribe('command.issued', (event) => void issued.push(event));
    const response = await call(h.server, 'POST', `/api/dashboards/${second.id}/activate`, undefined, { 'content-type': 'application/json' });
    expect(response.statusCode).toBe(200);
    await flush(h.server);
    expect(issued).toEqual([{ type: 'command.issued', command: { type: 'dashboard.activate', id: second.id }, source: 'api' }]);
    expect(h.server.settings.get().activeDashboardId).toBe(second.id);
    expect(first.id).not.toBe(second.id);
    expect((await call(h.server, 'POST', '/api/dashboards/nope/activate', {})).statusCode).toBe(404);
  });

  it('PUT /api/settings/order changes the order; an order with other dashboards gets 400', async () => {
    const h = await make();
    const a = await create(h.server, newBoard('A'));
    const b = await create(h.server, newBoard('B'));
    const order = [b.id, WELCOME_DASHBOARD_ID, a.id];
    const response = await call(h.server, 'PUT', '/api/settings/order', { order });
    expect(response.statusCode).toBe(200);
    expect(h.server.settings.get().dashboardOrder).toEqual(order);
    expect(((await call(h.server, 'GET', '/api/dashboards')).json() as { dashboards: { id: string }[] }).dashboards.map((d) => d.id)).toEqual(order);
    expect((await call(h.server, 'PUT', '/api/settings/order', { order: [a.id, b.id] })).statusCode).toBe(400);
    expect(h.server.settings.get().dashboardOrder).toEqual(order);
  });
});

describe('request checks', () => {
  it('a POST with an unknown Origin gets 403 and changes nothing', async () => {
    const h = await make();
    const response = await call(h.server, 'POST', '/api/dashboards', newBoard(), { origin: 'https://evil.example' });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'forbidden_origin' });
    expect((await call(h.server, 'POST', '/api/dashboards', newBoard(), { origin: 'null' })).statusCode).toBe(403);
    expect(savedIds(h.server)).toEqual([WELCOME_DASHBOARD_ID]);
  });

  it('a Host that is not allowed gets 403 (also on a GET: DNS rebinding)', async () => {
    const h = await make();
    expect((await call(h.server, 'POST', '/api/dashboards', newBoard(), { host: 'evil.example:8080' })).statusCode).toBe(403);
    expect((await call(h.server, 'GET', '/api/dashboards', undefined, { host: 'rebind.example' })).statusCode).toBe(403);
    expect(savedIds(h.server)).toEqual([WELCOME_DASHBOARD_ID]);
  });

  it('a request with no Origin (curl) on an allowed Host is accepted', async () => {
    const h = await make();
    const response = await h.server.api.inject({ method: 'POST', url: '/api/dashboards', headers: { host: '127.0.0.1:8080', 'content-type': 'application/json' }, payload: JSON.stringify(newBoard()) });
    expect(response.statusCode).toBe(201);
  });

  it('a mutation that is not application/json gets 415 and changes nothing', async () => {
    const h = await make();
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      const response = await call(h.server, 'POST', '/api/dashboards', undefined, { 'content-type': type });
      expect(response.statusCode).toBe(415);
    }
    const plain = await h.server.api.inject({ method: 'POST', url: '/api/dashboards', headers: { host: HOST, 'content-type': 'text/plain' }, payload: JSON.stringify(newBoard()) });
    expect(plain.statusCode).toBe(415);
    const none = await h.server.api.inject({ method: 'POST', url: '/api/commands', headers: { host: HOST } });
    expect(none.statusCode).toBe(415);
    expect(savedIds(h.server)).toEqual([WELCOME_DASHBOARD_ID]);
  });

  it('application/json with parameters or in another case is accepted by the check and by the parser', async () => {
    const h = await make();
    for (const type of ['application/json; charset=utf-8', 'Application/JSON']) {
      const response = await call(h.server, 'POST', '/api/dashboards', newBoard(), { 'content-type': type });
      expect(response.statusCode).toBe(201);
    }
  });

  it('a body larger than 256 KB gets 413 and nothing is persisted', async () => {
    const h = await make();
    const big = { ...newBoard(), padding: 'x'.repeat(API_BODY_LIMIT) };
    const response = await call(h.server, 'POST', '/api/dashboards', big);
    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ code: 'body_too_large' });
    expect(savedIds(h.server)).toEqual([WELCOME_DASHBOARD_ID]);
  });

  it('JSON that does not parse gets 400', async () => {
    const h = await make();
    const response = await h.server.api.inject({ method: 'POST', url: '/api/dashboards', headers: { host: HOST, 'content-type': 'application/json' }, payload: '{"name":' });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: 'bad_request', message: 'the request is not valid' });
  });

  it('more than 60 requests in one minute from one IP get 429; the next minute is accepted again', async () => {
    const h = await make();
    for (let index = 0; index < API_RATE_LIMIT; index += 1) expect((await call(h.server, 'GET', '/api/health')).statusCode).toBe(200);
    const limited = await call(h.server, 'GET', '/api/health');
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // A different IP has its own count.
    expect((await h.server.api.inject({ method: 'GET', url: '/api/health', headers: { host: HOST }, remoteAddress: '192.168.1.20' })).statusCode).toBe(200);
    h.clock.advanceMonotonic(API_RATE_WINDOW_MS);
    expect((await call(h.server, 'GET', '/api/health')).statusCode).toBe(200);
  });

  it('there are no CORS headers (closed CORS), and an unknown route gets a JSON 404', async () => {
    const h = await make();
    const response = await call(h.server, 'GET', '/api/dashboards');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    const missing = await call(h.server, 'GET', '/api/nothing');
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ code: 'not_found' });
  });
});

describe('commands', () => {
  it('a destructive command is rejected (403) until ADR-0006, also with confirmed: true, and nothing is issued', async () => {
    const h = await make();
    const issued: DomainEvent[] = [];
    h.server.bus.subscribe('command.issued', (event) => void issued.push(event));
    for (const command of [
      { type: 'device.reboot', confirmed: true },
      { type: 'connection.delete', id: 'c1', confirmed: true },
      { type: 'network.wifi.set', ssid: 'home', psk: 'secret-psk', confirmed: true },
    ]) {
      const response = await call(h.server, 'POST', '/api/commands', command);
      expect(response.statusCode).toBe(403);
      expect(response.body).not.toContain('secret-psk');
    }
    await flush(h.server);
    expect(issued).toEqual([]);
  });

  it('display.refresh is dispatched (refresh.requested); an invalid command gets 400', async () => {
    const h = await make();
    const requested: DomainEvent[] = [];
    h.server.bus.subscribe('refresh.requested', (event) => void requested.push(event));
    expect((await call(h.server, 'POST', '/api/commands', { type: 'display.refresh' })).statusCode).toBe(200);
    await flush(h.server);
    expect(requested).toEqual([{ type: 'refresh.requested', force: true }]);
    const unknown = await call(h.server, 'POST', '/api/commands', { type: 'nope' });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toMatchObject({ code: 'unknown' });
    expect((await call(h.server, 'POST', '/api/commands', { type: 'dashboard.activate' })).statusCode).toBe(400);
  });
});

describe('read routes', () => {
  it('GET /api/data/:instanceId gives the SlotState of each slot, in the active dashboard or in ?dashboardId=', async () => {
    const h = await make();
    const a = await create(h.server, newBoard('A', 'BTC'));
    const b = await create(h.server, newBoard('B', 'ETH'));
    expect((await call(h.server, 'POST', `/api/dashboards/${a.id}/activate`, {})).statusCode).toBe(200);
    await flush(h.server);
    // The scheduler requests the mock provider of the active dashboard (jitter 0).
    h.timers.advance(S);
    await flush(h.server);

    const instanceA = a.widgets[0]!.instanceId;
    const response = await call(h.server, 'GET', `/api/data/${instanceA}`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ dashboardId: a.id, instanceId: instanceA, status: 'available', slots: { quote: { status: 'ok' } } });

    // The other dashboard is not active: nothing requested its key, so its slot is loading.
    const instanceB = b.widgets[0]!.instanceId;
    expect((await call(h.server, 'GET', `/api/data/${instanceB}`)).statusCode).toBe(404);
    const other = await call(h.server, 'GET', `/api/data/${instanceB}?dashboardId=${b.id}`);
    expect(other.json()).toMatchObject({ dashboardId: b.id, slots: { quote: { status: 'loading' } } });
  });

  it('GET /api/dashboards/:id/data gives the SlotState of each instance in one request: ok, error with its code, loading, unbound', async () => {
    const h = await make();
    const quote = (providerId: string | null) => ({
      widgetType: 'price',
      widgetVersion: 1,
      layout: { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
      config: {},
      bindings: { quote: providerId === null ? null : { providerId, query: { symbol: 'BTC' } } },
    });
    const board = await create(h.server, {
      name: 'States',
      canvas: { width: 800, height: 480, background: 'bg' },
      widgets: [quote('mock:market.quote'), quote('mock:market.quote:error'), quote('mock:market.quote:slow'), quote(null)],
    });
    const statuses = async () => {
      const response = await call(h.server, 'GET', `/api/dashboards/${board.id}/data`);
      expect(response.statusCode).toBe(200);
      const body = response.json() as { dashboardId: string; updatedAt: string; active: boolean; instances: { instanceId: string; status: string; slots: Record<string, unknown> }[] };
      expect(body.dashboardId).toBe(board.id);
      expect(body).toHaveProperty('updatedAt', board.updatedAt);
      expect(body.instances.map((instance) => instance.instanceId)).toEqual(board.widgets.map((widget) => widget.instanceId));
      return { active: body.active, slots: body.instances.map((instance) => instance.slots['quote']) };
    };

    // Not active: the scheduler requests nothing for it.
    expect(await statuses()).toMatchObject({ active: false, slots: [{ status: 'loading' }, { status: 'loading' }, { status: 'loading' }, { status: 'unbound' }] });

    expect((await call(h.server, 'POST', `/api/dashboards/${board.id}/activate`, {})).statusCode).toBe(200);
    // `flush` waits for the requests in flight, and the slow mock waits for the fake timers: only ticks here.
    const ticks = async () => {
      for (let round = 0; round < 20; round += 1) await tick();
    };
    await ticks();
    h.timers.advance(S);
    await ticks();
    expect(await statuses()).toMatchObject({
      active: true,
      slots: [{ status: 'ok' }, { status: 'error', error: { code: 'upstream' } }, { status: 'loading' }, { status: 'unbound' }],
    });

    // The slow mock answers after 5 s.
    h.timers.advance(5 * S);
    await flush(h.server);
    expect((await statuses()).slots[2]).toMatchObject({ status: 'ok' });

    expect((await call(h.server, 'GET', '/api/dashboards/nope/data')).statusCode).toBe(404);
  });

  it('GET /api/dashboards/:id/data gives stale (with no lastError) when the value is older than the maxAgeMs of the widget', async () => {
    const h = await make();
    const board = await create(h.server);
    await call(h.server, 'POST', `/api/dashboards/${board.id}/activate`, {});
    await flush(h.server);
    h.timers.advance(S);
    await flush(h.server);
    const slot = async () => ((await call(h.server, 'GET', `/api/dashboards/${board.id}/data`)).json() as { instances: { slots: { quote: unknown } }[] }).instances[0]!.slots.quote;
    expect(await slot()).toMatchObject({ status: 'ok' });

    // A different dashboard is active: nothing requests the key again. The price widget has a
    // `maxAgeMs` of 15 min, so after 16 min of the fake clock its value is stale.
    await call(h.server, 'POST', `/api/dashboards/${WELCOME_DASHBOARD_ID}/activate`, {});
    await flush(h.server);
    h.clock.advanceWall(16 * 60 * S);
    h.timers.advance(16 * 60 * S);
    await flush(h.server);
    const stale = await slot();
    expect(stale).toMatchObject({ status: 'stale', observedAt: WALL });
    expect(stale).not.toHaveProperty('lastError');
  });

  it('GET /api/display/state gives the state, the next refresh in wall-clock time and schedule.warnings', async () => {
    const h = await make();
    const created = await create(h.server);
    await call(h.server, 'POST', `/api/dashboards/${created.id}/activate`, {});
    await flush(h.server);
    const state = (await call(h.server, 'GET', '/api/display/state')).json() as { state: string; activeDashboardId: string; nextRefreshAt: string | null; schedule: { warnings: unknown[] } };
    expect(state.activeDashboardId).toBe(created.id);
    expect(state.schedule.warnings).toEqual([]);
    // The coordinator waits for its coalescing window of 10 s.
    expect(state.state).toBe('WAITING');
    expect(state.nextRefreshAt).toBe('2026-12-05T10:00:10.000Z');
  });

  it('GET /api/display/state gives nextRefreshAt null without a synced clock', async () => {
    const clock = createFakeClock({ wall: WALL, bootId: 'boot-api', timeSync: { isSynced: () => false } });
    const timers = createFakeTimers(clock);
    const server = await createServer({ config: configOf(), clock, timers, random: () => 0, logLevel: 'silent', widgetsDir });
    open.push(server);
    await server.start();
    const created = await create(server);
    await call(server, 'POST', `/api/dashboards/${created.id}/activate`, {});
    await flush(server);
    const state = (await call(server, 'GET', '/api/display/state')).json() as { state: string; nextRefreshAt: string | null };
    expect(state.state).toBe('WAITING');
    expect(state.nextRefreshAt).toBeNull();
  });

  it('GET /api/widgets/catalog lists the widgets with their schemas', async () => {
    const h = await make();
    const catalog = (await call(h.server, 'GET', '/api/widgets/catalog')).json() as { widgets: { id: string; slots: Record<string, { capability: string }>; config: { properties?: object } }[] };
    const price = catalog.widgets.find((widget) => widget.id === 'price');
    expect(price?.slots['quote']?.capability).toBe('market.quote');
    expect(price?.config.properties).toHaveProperty('changeWindow');
  });

  it('GET /api/providers returns the manifests without credentials', async () => {
    const h = await make();
    const response = await call(h.server, 'GET', '/api/providers');
    const { providers } = response.json() as { providers: { id: string; auth: { kind: string }; capabilities: string[] }[] };
    expect(providers.map((provider) => provider.id)).toContain('mock:market.quote');
    // The real providers of `@magicdashboard/providers` are installed by default (card 2.8).
    expect(providers.find((provider) => provider.id === 'coinbase')).toMatchObject({ auth: { kind: 'none' }, capabilities: ['market.quote'] });
    expect(providers.every((provider) => provider.auth.kind === 'none')).toBe(true);
    expect(response.body).not.toMatch(/credential|secret|token/i);
  });
});

describe('POST /api/dashboards/:id/preview', () => {
  it('renders the unsaved dashboard of the body as a PNG and changes nothing: store, coordinator, frame file', async () => {
    const h = await make();
    const created = await create(h.server);
    await call(h.server, 'POST', `/api/dashboards/${created.id}/activate`, {});
    await flush(h.server);
    // Let the first refresh write the frame, so the test can see that the preview does not write it again.
    for (let index = 0; index < 15; index += 1) {
      h.timers.advance(S);
      await flush(h.server);
    }
    const frameBefore = await nodeFs.readFile(join(dataDir, FRAME_FILE));
    const stateBefore = h.server.coordinator.state();
    const completed: DomainEvent[] = [];
    h.server.bus.subscribe('refresh.completed', (event) => void completed.push(event));

    const response = await call(h.server, 'POST', `/api/dashboards/${created.id}/preview?profile=file`, { ...newBoard('Unsaved'), canvas: { width: 800, height: 480, background: 'accent' } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    const png = decode(response.rawPayload);
    expect([png.width, png.height]).toEqual([800, 480]);
    expect(response.rawPayload.equals(frameBefore)).toBe(false);

    await flush(h.server);
    expect(h.server.coordinator.state()).toEqual(stateBefore);
    expect(completed).toEqual([]);
    expect((await nodeFs.readFile(join(dataDir, FRAME_FILE))).equals(frameBefore)).toBe(true);
    expect(h.server.store.dashboards.get(created.id as never)?.name).toBe('Prices');
  });

  it('with simulateHatE (180 s policy), previews in the cooldown answer at once and do not request, delay or reset a refresh', async () => {
    const h = await make({ simulateHatE: true });
    const completed: number[] = [];
    h.server.bus.subscribe('refresh.completed', () => void completed.push(h.clock.monotonicNow()));
    const advance = async (ms: number) => {
      for (let done = 0; done < ms; done += S) {
        h.timers.advance(S);
        await flush(h.server);
      }
    };
    const preview = async (name: string) => {
      const response = await call(h.server, 'POST', `/api/dashboards/${WELCOME_DASHBOARD_ID}/preview?profile=file`, newBoard(name));
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('image/png');
      return response;
    };
    const displayState = async () => (await call(h.server, 'GET', '/api/display/state')).json() as unknown;

    // The boot refresh of the welcome dashboard.
    for (let second = 0; second < 60 && completed.length === 0; second += 1) await advance(S);
    expect(completed).toHaveLength(1);
    const firstAt = completed[0] as number;
    const frameAfterFirst = await nodeFs.readFile(join(dataDir, FRAME_FILE));

    // IDLE: previews (10 s after the refresh, so in the cooldown) answer with no time step, and
    // the coordinator gets no request from them: no refresh comes in the next 200 s.
    await advance(10 * S);
    const idle = h.server.coordinator.state();
    expect(idle).toEqual({ name: 'IDLE' });
    const idleDisplay = await displayState();
    await preview('One');
    await preview('Two');
    expect(h.server.coordinator.state()).toEqual(idle);
    expect(await displayState()).toEqual(idleDisplay);
    await advance(200 * S);
    expect(completed).toHaveLength(1);
    expect((await nodeFs.readFile(join(dataDir, FRAME_FILE))).equals(frameAfterFirst)).toBe(true);

    // WAITING: a forced refresh 10 s after a new refresh waits for the cooldown. Previews in that
    // time do not change the state or the next refresh time, and the refresh comes when the
    // cooldown of the last real refresh ends, not 180 s after a preview.
    await h.server.dispatch({ type: 'display.refresh' }, 'api');
    for (let second = 0; second < 60 && completed.length === 1; second += 1) await advance(S);
    expect(completed).toHaveLength(2);
    const secondAt = completed[1] as number;
    expect(secondAt - firstAt).toBeGreaterThanOrEqual(180 * S);
    await advance(10 * S);
    await h.server.dispatch({ type: 'display.refresh' }, 'api');
    await flush(h.server);
    const waiting = h.server.coordinator.state();
    expect(waiting).toEqual({ name: 'WAITING' });
    const waitingDisplay = await displayState();
    await advance(60 * S);
    const previewedAt = h.clock.monotonicNow();
    await preview('Three');
    await advance(S);
    await preview('Four');
    expect(h.server.coordinator.state()).toEqual(waiting);
    expect(await displayState()).toEqual(waitingDisplay);
    expect(completed).toHaveLength(2);
    for (let second = 0; second < 200 && completed.length === 2; second += 1) await advance(S);
    expect(completed).toHaveLength(3);
    const thirdAt = completed[2] as number;
    // The cooldown counts from the second refresh only (with the 1 s steps of the test).
    expect(thirdAt - secondAt).toBeGreaterThanOrEqual(180 * S);
    expect(thirdAt - secondAt).toBeLessThanOrEqual(181 * S);
    expect(thirdAt - previewedAt).toBeLessThan(180 * S);
  });

  it('?profile=hat-e gives the quantized preview: only the 6 panel colors, drawn with the HAT (E) theme', async () => {
    const h = await make();
    const created = await create(h.server);
    const stateBefore = h.server.coordinator.state();
    const response = await call(h.server, 'POST', `/api/dashboards/${created.id}/preview?profile=hat-e`, { ...newBoard('Unsaved'), canvas: { width: 800, height: 480, background: 'accent' } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    const png = decode(response.rawPayload);
    expect([png.width, png.height, png.channels]).toEqual([800, 480, 3]);
    const panelColors = new Set(['0,0,0', '255,255,255', '255,255,0', '255,0,0', '0,0,255', '0,255,0']);
    const colors = new Set<string>();
    for (let p = 0; p < 800 * 480; p += 1) colors.add(`${png.data[p * 3]},${png.data[p * 3 + 1]},${png.data[p * 3 + 2]}`);
    expect([...colors].filter((color) => !panelColors.has(color))).toEqual([]);
    // The background token `accent` is blue in the HAT (E) theme; a corner has no widget.
    expect([...png.data.subarray(0, 3)]).toEqual([0, 0, 255]);
    expect(h.server.coordinator.state()).toEqual(stateBefore);
  });

  it('an unknown profile gets 400; an invalid body gets 400', async () => {
    const h = await make();
    const created = await create(h.server);
    expect((await call(h.server, 'POST', `/api/dashboards/${created.id}/preview?profile=lcd`, newBoard())).statusCode).toBe(400);
    expect((await call(h.server, 'POST', `/api/dashboards/${created.id}/preview?profile=constructor`, newBoard())).statusCode).toBe(400);
    expect((await call(h.server, 'POST', `/api/dashboards/${created.id}/preview`, { name: '' })).statusCode).toBe(400);
  });
});

describe('GET /api/assets/:hash', () => {
  it('serves a file of a widget assets/ folder by the sha256 of its bytes, and 404 for an unknown hash', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    await nodeFs.mkdir(join(widgetsDir, 'logo', 'assets'), { recursive: true });
    await nodeFs.writeFile(join(widgetsDir, 'logo', 'assets', 'logo.png'), bytes);
    await nodeFs.writeFile(join(widgetsDir, 'logo', 'assets', 'notes.txt'), 'not served');
    const h = await make();
    const hash = createHash('sha256').update(bytes).digest('hex');
    const response = await call(h.server, 'GET', `/api/assets/${hash}`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['cache-control']).toContain('immutable');
    expect(new Uint8Array(response.rawPayload)).toEqual(bytes);
    const text = createHash('sha256').update('not served').digest('hex');
    expect((await call(h.server, 'GET', `/api/assets/${text}`)).statusCode).toBe(404);
    expect((await call(h.server, 'GET', '/api/assets/..%2F..%2Fetc%2Fpasswd')).statusCode).toBe(404);
  });

  it('serves an image of the image cache by its hash (the cache of an earlier run, read from dataDir)', async () => {
    // An earlier run downloaded the icon of a quote: the cache is on disk before the server opens it.
    const iconUrl = 'https://assets.example.com/btc.png';
    const data = new Uint8Array(4 * 4 * 4).fill(200);
    const icon = encode({ width: 4, height: 4, data, channels: 4, depth: 8 });
    const http: HttpClient = { request: async () => ({ status: 200, headers: {}, text: async () => '', json: async () => null, bytes: async () => icon }) };
    const earlier = await openImageCache({
      dataDir,
      rasterize: resvgRasterize,
      providerOf: (id) => (id === 'coingecko' ? { hosts: ['assets.example.com'], http } : undefined),
      dataSchemaOf: (id) => (id === marketQuote.id ? marketQuote.data : undefined),
      logger: { debug: () => undefined, warn: () => undefined },
      clock: createFakeClock(),
    });
    const [outcome] = await earlier.ingest({
      providerId: 'coingecko' as ProviderId,
      capabilityId: marketQuote.id as CapabilityId,
      data: marketQuote.data.parse({ ...marketQuote.examples.minimal, icon: { url: iconUrl } }),
    });
    await earlier.flush();
    if (outcome?.status !== 'cached') throw new Error('the icon was not cached');

    const h = await make();
    const response = await call(h.server, 'GET', `/api/assets/${outcome.hash}`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect([decode(response.rawPayload).width, decode(response.rawPayload).height]).toEqual([4, 4]);
  });
});

describe('logs', () => {
  it('a request line has no body, no Authorization or Cookie header and no query value', async () => {
    const h = await make();
    await h.server.api.inject({
      method: 'POST',
      url: '/api/commands?token=query-secret',
      headers: { host: HOST, 'content-type': 'application/json', authorization: 'Bearer header-secret', cookie: 'sid=cookie-secret' },
      payload: JSON.stringify({ type: 'network.wifi.set', ssid: 'home', psk: 'body-secret', confirmed: true }),
    });
    const text = h.logText();
    expect(text).toContain('request completed');
    for (const secret of ['query-secret', 'header-secret', 'cookie-secret', 'body-secret']) expect(text).not.toContain(secret);
  });
});

describe('stop', () => {
  it('closes the HTTP server first: it no longer listens when the scheduler stops, and the port is closed after', async () => {
    const h = await make();
    let addressWhenSchedulerStops: unknown = 'not called';
    const stopScheduler = h.server.scheduler.stop.bind(h.server.scheduler);
    (h.server.scheduler as { stop: () => void }).stop = () => {
      addressWhenSchedulerStops = h.server.address();
      stopScheduler();
    };
    const address = h.server.address();
    expect(address?.port).toBeGreaterThan(0);
    const health = await fetch(`http://127.0.0.1:${address?.port}/api/health`);
    expect(health.status).toBe(200);
    await h.server.stop();
    expect(addressWhenSchedulerStops).toBeNull();
    expect(h.server.address()).toBeNull();
    await expect(fetch(`http://127.0.0.1:${address?.port}/api/health`)).rejects.toThrow();
  });
});
