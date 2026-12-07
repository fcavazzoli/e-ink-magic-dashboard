import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';

import { readInstance, resolveSlots, type CommandDispatcher, type ProviderCatalog } from '@magicdashboard/core';
import { encodeFramePng, encodeIndexedFramePng, fileProfile, hatE } from '@magicdashboard/display';
import { renderDashboard, type Rasterize, type RendererFont } from '@magicdashboard/renderer';
import type { Assets, WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Clock, Command, Dashboard, DashboardId, DomainEvent, Frame, Theme, WidgetInstance } from '@magicdashboard/types';
import { fastify, LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';

import type { EventBus, Unsubscribe } from '../bus/event-bus.js';
import { publishDelivered } from '../bus/publish-delivered.js';
import { renderContextOf, slotContextOf, type RefreshCoordinator } from '../coordinator/coordinator.js';
import { createHealthCollector, healthReport, type HealthStatus } from '../health/health.js';
import type { ImageCache } from '../images/image-cache.js';
import type { LogLevel, Logger } from '../logger/logger.js';
import type { NetworkStatus } from '../network/network-status.js';
import type { ProviderSet } from '../providers/provider-set.js';
import type { Scheduler } from '../scheduler/scheduler.js';
import type { DeviceSettingsService } from '../settings/device-settings-service.js';
import type { SnapshotStore } from '../snapshots/snapshot-store.js';
import type { WelcomeKeeper } from '../system/welcome-dashboard.js';
import type { Store } from '../store/repositories.js';
import { providerCatalogEntry, widgetCatalogEntry } from './catalog.js';
import { buildDashboard, nextUpdatedAt } from './dashboard-input.js';
import { toFastifyLogger } from './fastify-logger.js';
import { EDITOR_CSP, editorResponse, type EditorFiles } from './editor-files.js';
import { createRateLimiter, type RateLimiter } from './rate-limit.js';
import { contentTypeAllowed, hasBody, hostAllowed, originAllowed } from './request-guards.js';
import { SSE_EVENT_TYPES, sseFrame, toSseMessage } from './sse.js';
import type { WidgetAssetIndex } from './widget-assets.js';

/** The largest request body: 256 KB [PROPOSED, ADR-0018, card 1.25]. A larger body gets 413. */
export const API_BODY_LIMIT = 256 * 1024;

/**
 * The commands that are destructive (INV-017): the API rejects them with 403 until ADR-0006
 * gives the auth (AGENTS.md rule 14). A destructive command is a command with `confirmed`.
 */
const destructiveCommandTypes = ['device.reboot', 'connection.delete', 'network.wifi.set'] as const satisfies readonly Extract<
  Command,
  { confirmed: boolean }
>['type'][];

// A command with `confirmed` that is not in the list above fails to compile here.
type MissingDestructive = Exclude<Extract<Command, { confirmed: boolean }>['type'], (typeof destructiveCommandTypes)[number]>;
const allDestructiveTypesListed: [MissingDestructive] extends [never] ? true : MissingDestructive = true;
void allDestructiveTypesListed;

export const DESTRUCTIVE_COMMAND_TYPES: ReadonlySet<string> = new Set(destructiveCommandTypes);

/**
 * The profiles of the preview [PROPOSED, ADR-0018, row "Preview profiles"]: the theme to draw
 * with, and the PNG of the final frame of the profile (the `encode` of a panel is not a PNG).
 * Only pure parts: `hat-e` quantizes with `toPalette` and paints each panel code with its
 * `measuredRgb` (card 1.32); it never encodes for the panel or touches an adapter.
 */
const previewProfiles: Readonly<Record<string, { theme: Theme; png: (frame: Frame) => Uint8Array }>> = {
  file: { theme: fileProfile.theme, png: (frame) => encodeFramePng(fileProfile.toPalette(frame)) },
  'hat-e': { theme: hatE.theme, png: (frame) => encodeIndexedFramePng(hatE.toPalette(frame)) },
};

export type ApiOptions = {
  allowedHosts: readonly string[];
  clock: Clock;
  logger: Logger;
  logLevel: LogLevel;
  bus: EventBus;
  store: Pick<Store, 'dashboards'>;
  settings: Pick<DeviceSettingsService, 'get' | 'setDashboardOrder' | 'settled'>;
  /** The welcome keeper (card 1.27): a delete of the last dashboard waits for the new welcome dashboard. */
  welcome: Pick<WelcomeKeeper, 'settled'>;
  dispatch: CommandDispatcher;
  snapshots: Pick<SnapshotStore, 'list' | 'isStale'>;
  /** The network port (card 2.4 gives the real one): the network area of `GET /api/health` (card 2.14). */
  network: NetworkStatus;
  scheduler: Pick<Scheduler, 'warnings' | 'maxAgeMsOf'>;
  images: Pick<ImageCache, 'read'>;
  coordinator: Pick<RefreshCoordinator<Frame>, 'state'>;
  registry: WidgetRegistry;
  providers: Pick<ProviderSet, 'providers' | 'catalog'>;
  fonts: readonly RendererFont[];
  rasterize: Rasterize;
  /** The `Assets` of one widget in the preview (the same as the coordinator). */
  assetsFor: (instance: WidgetInstance) => Assets;
  widgetAssets: WidgetAssetIndex;
  /** The editor build (card 1.28), served at `/` with the strict CSP; `null` when it is not built. */
  editor: EditorFiles | null;
  /** The liveness of the process: `GET /api/health` gives 200 only for `ok`. */
  health: () => HealthStatus;
  /** Default: `randomUUID` (UUID v4). */
  newId?: () => string;
  /** Default: 60 requests per minute for each IP [PROPOSED, ADR-0018]. */
  rateLimiter?: RateLimiter;
};

export type Api = {
  readonly app: FastifyInstance;
  /** Ends each open SSE stream. `app.close()` calls it too. */
  closeStreams(): void;
};

type ErrorBody = { code: string; message: string; issues?: readonly unknown[] };

const errorBody = (code: string, message: string, issues?: readonly unknown[]): ErrorBody => (issues === undefined ? { code, message } : { code, message, issues });

const send = (reply: FastifyReply, status: number, body: ErrorBody) => reply.code(status).send(body);

const idParams = z.object({ id: z.string().min(1).max(64) });
const hashParams = z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/) });
const instanceParams = z.object({ instanceId: z.string().min(1).max(64) });
const dataQuery = z.object({ dashboardId: z.string().min(1).max(64).optional() });
const previewQuery = z.object({ profile: z.string().min(1).max(32).optional() });
const orderBody = z.object({ order: z.array(z.string().min(1).max(64)).max(1000) });

/** The status code of each result code of the dispatcher (ADR-0018, row "Command dispatcher result"). */
const commandStatus = { unknown: 400, invalid: 400, unconfirmed: 400, failed: 500 } as const;

/** The catch-all route of the editor files (card 1.28). */
const EDITOR_ROUTE = '/*';

/** A path of the API (`/api` or under it), with or without a query. */
const isApiPath = (url: string): boolean => {
  const path = url.split('?', 1)[0] ?? '';
  return path === '/api' || path.startsWith('/api/');
};

/**
 * The HTTP API of Phase 1 (card 1.25) on Fastify [PROPOSED, ADR-0018]. It makes the app and its
 * routes; it does not listen (the composition root calls `listen` in `start()`). Each request
 * goes through, in this order and before the body is read (`onRequest`):
 * 1. the rate limit (60 requests per minute for each IP, only for the paths under `/api`) → 429;
 * 2. `Host` in `allowedHosts` (DNS rebinding) and `Origin` (if present) on an allowed host → 403;
 * 3. the auth middleware, which lets all requests through now: `TODO(ADR-0006)`;
 * 4. `Content-Type: application/json` on a mutation → 415.
 * Then Fastify reads the body: more than 256 KB → 413; JSON that does not parse → 400. Only the
 * JSON parser is registered (no `text/plain`), and there are no CORS headers (closed CORS).
 * An error body is `{ code, message, issues? }` and never has a secret or the text of an internal
 * error; only the `issues` of a dashboard write name the fields of the body of the user.
 */
export function createApi(options: ApiOptions): Api {
  const { clock, logger, bus, store, settings, registry } = options;
  const newId = options.newId ?? randomUUID;
  const limiter = options.rateLimiter ?? createRateLimiter({ clock });

  const app = fastify({
    loggerInstance: toFastifyLogger(logger, options.logLevel),
    // One line for each request at its end (`onResponse` below), not two.
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: API_BODY_LIMIT,
    // The IP of the socket: no proxy in front of the server, so `X-Forwarded-For` is not trusted.
    trustProxy: false,
    // `__proto__` and `constructor.prototype` in a JSON body are errors (400).
    onProtoPoisoning: 'error',
    onConstructorPoisoning: 'error',
    return503OnClosing: true,
  });

  // Only JSON: the default `text/plain` parser goes. An empty body with the JSON type is
  // `undefined` (a `POST` with no fields, as `activate`), not an error.
  const jsonParser = app.getDefaultJsonParser('error', 'error');
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') {
      done(null, undefined);
      return;
    }
    jsonParser(request, body as string, done);
  });

  // The metrics and the last refresh for `GET /api/health` (card 2.14), from the creation of the API.
  const startedAtMono = clock.monotonicNow();
  const collector = createHealthCollector({ bus, clock });

  // The next refresh, in wall-clock time: the last `refresh.scheduled` of the coordinator.
  let nextRefreshAt: string | null = null;
  const unsubscribeSchedule = bus.subscribe('refresh.scheduled', (event) => {
    nextRefreshAt = event.at;
  });

  app.addHook('onRequest', async (request, reply) => {
    // Only the API counts in the rate limit: the editor files are in memory, and a 429 on a script
    // of the editor would leave an empty page [PROPOSED, ADR-0018, row "Editor files on the server"].
    // The matched route, not the URL text: an encoded path such as `/%61pi/...` can match an API route.
    const editorFile = request.routeOptions.url === EDITOR_ROUTE && !isApiPath(request.url);
    const decision = editorFile ? ({ allowed: true } as const) : limiter.take(request.ip);
    if (!decision.allowed) {
      return reply
        .code(429)
        .header('retry-after', String(Math.max(1, Math.ceil(decision.retryAfterMs / 1000))))
        .send(errorBody('rate_limited', 'too many requests'));
    }
    if (!hostAllowed(request.headers.host, options.allowedHosts)) return send(reply, 403, errorBody('forbidden_host', 'the Host header is not allowed'));
    if (!originAllowed(request.headers.origin, options.allowedHosts)) return send(reply, 403, errorBody('forbidden_origin', 'the Origin header is not allowed'));
    // TODO(ADR-0006): the auth middleware. Until ADR-0006 is accepted it lets all requests through
    // (card 1.25); the destructive commands are rejected in `POST /api/commands` (AGENTS.md rule 14).
    if (!authorized(request)) return send(reply, 401, errorBody('unauthorized', 'authentication is required'));
    if (!contentTypeAllowed(request.method, request.headers['content-type'], hasBody(request.headers))) {
      return send(reply, 415, errorBody('unsupported_media_type', 'a mutation must send application/json'));
    }
    return undefined;
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.addHook('onResponse', async (request, reply) => {
    request.log.info({ req: request, res: reply, responseTimeMs: Math.round(reply.elapsedTime) }, 'request completed');
  });

  app.setNotFoundHandler((request, reply) => send(reply, 404, errorBody('not_found', 'no such route')));

  app.setErrorHandler((error: { statusCode?: number; code?: string }, request, reply) => {
    const status = typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    if (status === 500) request.log.error({ err: error }, 'request failed');
    const body =
      status === 413
        ? errorBody('body_too_large', `the body is larger than ${API_BODY_LIMIT} bytes`)
        : status === 415
          ? errorBody('unsupported_media_type', 'a mutation must send application/json')
          : status === 500
            ? errorBody('internal', 'internal error')
            : errorBody('bad_request', 'the request is not valid');
    return send(reply, status, body);
  });

  // ---- Routes (plan, "Phase 1 API routes") ----

  // The liveness check of update.sh and of the artifact check: 200 and `status: 'ok'` only after
  // `start()`, else 503. The areas, the slots and the metrics never change the status code: a
  // network or provider problem must not make update.sh roll back (card 2.14) [PROPOSED, ADR-0018].
  app.get('/api/health', async (request, reply) => {
    const status = options.health();
    const report = healthReport({
      process: status,
      startedAtMono,
      clock,
      network: options.network,
      snapshots: options.snapshots.list(),
      isStale: (key) => options.snapshots.isStale(key),
      // A key with a `maxAgeMs` is a key that a widget of a planned dashboard uses (`planKeys`).
      isPlanned: (key) => options.scheduler.maxAgeMsOf(key) !== undefined,
      coordinatorState: options.coordinator.state().name,
      collector,
    });
    return reply.code(status === 'ok' ? 200 : 503).send(report);
  });

  const orderedDashboards = (): Dashboard[] => {
    const { dashboardOrder } = settings.get();
    const all = store.dashboards.list();
    const rank = new Map(dashboardOrder.map((id, index) => [id as string, index]));
    return [...all].sort((a, b) => (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER));
  };

  app.get('/api/dashboards', async () => {
    const current = settings.get();
    return { dashboards: orderedDashboards(), activeDashboardId: current.activeDashboardId, order: current.dashboardOrder };
  });

  /** Publishes the event, waits for its delivery, then for the reactions of the welcome keeper and of the settings. */
  const publishAndSettle = async (event: DomainEvent): Promise<void> => {
    await publishDelivered(bus, event);
    await options.welcome.settled();
    await settings.settled();
  };

  const dashboardOf = (params: unknown): Dashboard | undefined => {
    const parsed = idParams.safeParse(params);
    return parsed.success ? store.dashboards.get(parsed.data.id as DashboardId) : undefined;
  };

  const write = async (reply: FastifyReply, body: unknown, id: DashboardId, saved: Dashboard | null, status: number) => {
    const built = buildDashboard(body, { id, saved, updatedAt: nextUpdatedAt(clock.wallNow(), saved), newId, registry });
    if (!built.ok) return send(reply, 400, errorBody('invalid_dashboard', 'the dashboard is not valid', built.issues));
    await store.dashboards.put(built.dashboard);
    // The settings service puts a new dashboard at the end of the order: an `activate` after the
    // response finds it.
    await publishAndSettle({ type: 'dashboard.changed', id });
    return reply.code(status).send(built.dashboard);
  };

  app.post('/api/dashboards', async (request, reply) => write(reply, request.body, newId() as DashboardId, null, 201));

  app.get('/api/dashboards/:id', async (request, reply) => {
    const dashboard = dashboardOf(request.params);
    return dashboard === undefined ? send(reply, 404, errorBody('not_found', 'no such dashboard')) : dashboard;
  });

  app.put('/api/dashboards/:id', async (request, reply) => {
    const saved = dashboardOf(request.params);
    if (saved === undefined) return send(reply, 404, errorBody('not_found', 'no such dashboard'));
    return write(reply, request.body, saved.id, saved, 200);
  });

  app.delete('/api/dashboards/:id', async (request, reply) => {
    const saved = dashboardOf(request.params);
    if (saved === undefined || !(await store.dashboards.delete(saved.id))) return send(reply, 404, errorBody('not_found', 'no such dashboard'));
    // After the delete of the last dashboard, the response comes when the welcome dashboard is
    // saved, in the order and active (card 1.27).
    await publishAndSettle({ type: 'dashboard.deleted', id: saved.id });
    return reply.code(204).send();
  });

  const commandResult = async (reply: FastifyReply, command: unknown) => {
    const result = await options.dispatch(command, 'api');
    if (result.ok) return { ok: true };
    return send(reply, commandStatus[result.code], errorBody(result.code, result.message));
  };

  app.post('/api/dashboards/:id/activate', async (request, reply) => {
    const dashboard = dashboardOf(request.params);
    if (dashboard === undefined) return send(reply, 404, errorBody('not_found', 'no such dashboard'));
    return commandResult(reply, { type: 'dashboard.activate', id: dashboard.id });
  });

  // One preview at a time: Satori and resvg use much memory on the 1 GB Pi 2.
  let previewQueue: Promise<unknown> = Promise.resolve();
  app.post('/api/dashboards/:id/preview', async (request, reply) => {
    const saved = dashboardOf(request.params);
    if (saved === undefined) return send(reply, 404, errorBody('not_found', 'no such dashboard'));
    const query = previewQuery.safeParse(request.query);
    if (!query.success) return send(reply, 400, errorBody('bad_request', 'the query is not valid'));
    const profileId = query.data.profile ?? 'file';
    const preview = Object.hasOwn(previewProfiles, profileId) ? previewProfiles[profileId] : undefined;
    if (preview === undefined) return send(reply, 400, errorBody('unknown_profile', `the profile must be one of: ${Object.keys(previewProfiles).join(', ')}`));
    // The unsaved dashboard of the body, with the same rules as a save; nothing is saved.
    const built = buildDashboard(request.body, { id: saved.id, saved, updatedAt: clock.wallNow().toISOString(), newId, registry });
    if (!built.ok) return send(reply, 400, errorBody('invalid_dashboard', 'the dashboard is not valid', built.issues));
    const run = previewQueue.then(async () => {
      // Only the pure part of the profile: never the adapter or the coordinator (architecture §6).
      const ctx = renderContextOf(clock, settings.get());
      const snapshots = new Map(options.snapshots.list().map((snapshot) => [snapshot.key, snapshot]));
      const slots = resolveSlots(built.dashboard, snapshots, { registry, providers: options.providers.catalog, ctx: slotContextOf(ctx, clock) });
      const frame = await renderDashboard(built.dashboard, slots, {
        registry,
        theme: preview.theme,
        fonts: options.fonts,
        assetsFor: options.assetsFor,
        ctx,
        rasterize: options.rasterize,
        onTileError: (instanceId) => request.log.warn({ instanceId }, 'preview: a widget failed: its box shows the error tile'),
      });
      return preview.png(frame);
    });
    previewQueue = run.catch(() => undefined);
    const png = await run;
    return reply.code(200).type('image/png').send(Buffer.from(png.buffer, png.byteOffset, png.byteLength));
  });

  app.get('/api/widgets/catalog', async () => ({ widgets: registry.list().map(widgetCatalogEntry) }));

  app.get('/api/providers', async () => ({ providers: options.providers.providers.map(providerCatalogEntry) }));

  /**
   * The data of the instances of one dashboard: for each one, `status: 'available'` and the
   * `SlotState` of each slot (`resolveSlots` with `slotContextOf`: the exact time of now), or
   * `status: 'not-available'` with its `reason` and `slots: null`.
   */
  const instancesData = (dashboard: Dashboard, instances: readonly WidgetInstance[]) => {
    const catalog: ProviderCatalog = options.providers.catalog;
    const ctx = slotContextOf(renderContextOf(clock, settings.get()), clock);
    const snapshots = new Map(options.snapshots.list().map((snapshot) => [snapshot.key, snapshot]));
    const resolved = resolveSlots({ ...dashboard, widgets: [...instances] }, snapshots, { registry, providers: catalog, ctx });
    return instances.map((instance) => {
      const view = readInstance(instance, { registry, providers: catalog });
      if (view.status === 'not-available') return { instanceId: instance.instanceId, status: 'not-available' as const, reason: view.reason, slots: null };
      return { instanceId: instance.instanceId, status: 'available' as const, slots: resolved.get(instance.instanceId) ?? {} };
    });
  };

  app.get('/api/data/:instanceId', async (request, reply) => {
    const params = instanceParams.safeParse(request.params);
    const query = dataQuery.safeParse(request.query);
    if (!params.success || !query.success) return send(reply, 400, errorBody('bad_request', 'the request is not valid'));
    const dashboardId = query.data.dashboardId ?? settings.get().activeDashboardId;
    const dashboard = dashboardId === null || dashboardId === undefined ? undefined : store.dashboards.get(dashboardId as DashboardId);
    const instance = dashboard?.widgets.find((widget) => widget.instanceId === params.data.instanceId);
    if (dashboard === undefined || instance === undefined) return send(reply, 404, errorBody('not_found', 'no such widget instance'));
    const [data] = instancesData(dashboard, [instance]);
    return { dashboardId: dashboard.id, ...data };
  });

  // The data of all the instances of a dashboard in one request (card 1.33) [PROPOSED, ADR-0018,
  // row "Editor data states"]: the editor asks this route, not one request for each widget, so a
  // dashboard of 50 widgets costs one request of the 60 of each minute.
  app.get('/api/dashboards/:id/data', async (request, reply) => {
    const dashboard = dashboardOf(request.params);
    if (dashboard === undefined) return send(reply, 404, errorBody('not_found', 'no such dashboard'));
    return { dashboardId: dashboard.id, updatedAt: dashboard.updatedAt, active: settings.get().activeDashboardId === dashboard.id, instances: instancesData(dashboard, dashboard.widgets) };
  });

  app.get('/api/display/state', async () => ({
    state: options.coordinator.state().name,
    activeDashboardId: settings.get().activeDashboardId,
    // `null` with no scheduled refresh, or without a synced clock (the coordinator gives `null` then).
    nextRefreshAt,
    schedule: { warnings: options.scheduler.warnings() },
  }));

  app.post('/api/commands', async (request, reply) => {
    const body = request.body as { type?: unknown } | undefined;
    if (body !== null && typeof body === 'object' && typeof body.type === 'string' && DESTRUCTIVE_COMMAND_TYPES.has(body.type)) {
      return send(reply, 403, errorBody('forbidden_command', 'destructive commands are not available until the authentication of ADR-0006'));
    }
    return commandResult(reply, request.body);
  });

  app.put('/api/settings/order', async (request, reply) => {
    const body = orderBody.safeParse(request.body);
    if (!body.success) return send(reply, 400, errorBody('bad_request', 'the body must be { order: string[] }'));
    try {
      await settings.setDashboardOrder(body.data.order as DashboardId[]);
    } catch (error) {
      if (error instanceof RangeError) return send(reply, 400, errorBody('invalid_order', 'the order must have each dashboard one time'));
      throw error;
    }
    return { order: settings.get().dashboardOrder };
  });

  app.get('/api/assets/:hash', async (request, reply) => {
    const params = hashParams.safeParse(request.params);
    if (!params.success) return send(reply, 404, errorBody('not_found', 'no such asset'));
    const image = options.images.read(params.data.hash);
    const file = image === undefined ? options.widgetAssets.read(params.data.hash) : undefined;
    const asset = image ?? file;
    if (asset === undefined) return send(reply, 404, errorBody('not_found', 'no such asset'));
    // The hash is of the content: the response never changes.
    reply.header('cache-control', 'public, max-age=31536000, immutable');
    // An SVG of a widget runs no script and loads nothing, also when it is opened directly.
    if (asset.mediaType === 'image/svg+xml') reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    return reply.type(asset.mediaType).send(Buffer.from(asset.bytes.buffer, asset.bytes.byteOffset, asset.bytes.byteLength));
  });

  // ---- Editor (card 1.28) ----

  // Each `GET` that no API route matches. A path under `/api` stays a JSON 404. The other paths
  // give a file of the editor build, or `index.html` for a route of the editor (SPA). The request
  // checks of `onRequest` (`Host`, `Origin`) apply also here; the rate limit does not.
  app.get(EDITOR_ROUTE, async (request, reply) => {
    const urlPath = request.url.split('?', 1)[0] ?? '/';
    if (isApiPath(urlPath) || options.editor === null) return send(reply, 404, errorBody('not_found', 'no such route'));
    const file = editorResponse(options.editor, urlPath);
    if (file === undefined) return send(reply, 404, errorBody('not_found', 'no such file'));
    reply.header('content-security-policy', EDITOR_CSP);
    reply.header('referrer-policy', 'no-referrer');
    // `index.html` gets `no-store` (the `onSend` default): after an update, the browser loads the new build.
    if (file.immutable) reply.header('cache-control', 'public, max-age=31536000, immutable');
    return reply.type(file.mediaType).send(Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength));
  });

  // ---- SSE ----

  const streams = new Set<ServerResponse>();
  const closeStreams = () => {
    for (const stream of streams) stream.end();
    streams.clear();
  };

  app.get('/api/events', (request: FastifyRequest, reply: FastifyReply) => {
    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-content-type-options': 'nosniff',
    });
    // The current state first (only ids), then each event, in the same tick: no event is lost
    // between the two.
    const write = (text: string) => {
      if (!stream.writableEnded) stream.write(text);
    };
    write(sseFrame({ type: 'state', activeDashboardId: settings.get().activeDashboardId, coordinator: options.coordinator.state().name }));
    const unsubscribes: Unsubscribe[] = SSE_EVENT_TYPES.map((type) => bus.subscribe(type, (event: DomainEvent) => write(sseFrame(toSseMessage(event)))));
    streams.add(stream);
    const end = () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
      streams.delete(stream);
    };
    stream.on('close', end);
    request.log.info({ req: request }, 'event stream opened');
  });

  app.addHook('preClose', async () => {
    closeStreams();
  });
  app.addHook('onClose', async () => {
    unsubscribeSchedule();
    collector.stop();
  });

  return { app, closeStreams };
}

/**
 * The auth middleware. TODO(ADR-0006): until ADR-0006 (authentication and pairing) is accepted,
 * it lets all requests through, as card 1.25 says. It is the one place where the auth goes.
 */
const authorized = (request: FastifyRequest): boolean => {
  void request;
  return true;
};
