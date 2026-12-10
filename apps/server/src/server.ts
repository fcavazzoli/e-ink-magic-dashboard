import { join } from 'node:path';

import type { CommandDispatcher } from '@magicdashboard/core';
import type { DisplayDevice } from '@magicdashboard/display';
import { fileDevice, hatEDevice, type HatEAdapterOptions } from '@magicdashboard/display/adapters';
import { providers as realProviders } from '@magicdashboard/providers';
import { loadFonts } from '@magicdashboard/renderer';
import { resvgRasterize } from '@magicdashboard/renderer/resvg';
import { mockProviders, systemTimers, type AnyProvider, type HttpClient, type Timers } from '@magicdashboard/sdk/provider';
import type { Assets, WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Clock, Command, Frame, IndexedFrame, WidgetInstance } from '@magicdashboard/types';
import type { FastifyInstance } from 'fastify';
import { registry as defaultRegistry } from '@magicdashboard/widgets';

import type { ButtonEvent, ButtonInput } from './buttons/button-input.js';
import { createNoButtonInput } from './buttons/button-input.js';
import { createApi, type Api } from './api/app.js';
import type { HealthStatus } from './health/health.js';
import { defaultEditorDir, loadEditorFiles } from './api/editor-files.js';
import { defaultWidgetsSourceDir, loadWidgetAssets } from './api/widget-assets.js';
import { createEventBus, type EventBus } from './bus/event-bus.js';
import { createCommandHandlers } from './commands/command-handlers.js';
import { createServerDispatcher } from './commands/server-dispatcher.js';
import type { ServerConfig } from './config/server-config.js';
import { createCoordinator, type CoordinatorOptions, type RefreshCoordinator } from './coordinator/coordinator.js';
import { createHttpClient } from './http/http-client.js';
import { createSystemResolver, type Resolver } from './http/resolver.js';
import { openImageCache, type ImageCache } from './images/image-cache.js';
import { PRODUCTION_LOCK_DIR, acquireSpiLock, type SpiLock } from './lock/spi-lock.js';
import { createLogger, type LogLevel, type Logger, type LoggerOptions } from './logger/logger.js';
import { createSubscriberErrorReporter } from './logger/subscriber-errors.js';
import type { TimeSync, TimeSyncWatch } from './clock/time-sync.js';
import { createNetworkMonitor, linuxNetworkSources, type NetworkSources } from './network/network-monitor.js';
import { createDevelopmentNetworkStatus, type NetworkStatus } from './network/network-status.js';
import { capabilitiesOf, createProviderSet, type ProviderSet } from './providers/provider-set.js';
import { SYSTEM_PROVIDER_ID, adminUrlOf, createSystemProvider, readServerVersion, type SystemHost } from './providers/system-provider.js';
import { createQuotaGates } from './quota/quota-gates.js';
import { createScheduler, type Scheduler } from './scheduler/scheduler.js';
import { createDeviceSettingsService, readSystemTimeZone, type DeviceSettingsService } from './settings/device-settings-service.js';
import { createSnapshotStore, type SnapshotStore } from './snapshots/snapshot-store.js';
import { createPanelPreviewFile, type PanelPreviewFile } from './system/panel-preview-file.js';
import { createStatusScreen, type StatusScreen } from './system/status-screen.js';
import { createWelcomeKeeper, putWelcomeDashboardIfEmpty, type WelcomeKeeper } from './system/welcome-dashboard.js';
import { openJsonStore, type StoreFormatMigrations } from './store/json-store.js';
import type { Store } from './store/repositories.js';

/**
 * The PNG in `dataDir` [PROPOSED, ADR-0018]: the file profile writes each frame to it; with the
 * profile `hat-e`, the server writes the preview of the frame on the panel to it (card 3.4).
 */
export const FRAME_FILE = 'frame.png';

/** The display of the server: one of the two profiles of `config.profile` (ADR-0012). */
type ServerDevice = { kind: 'file'; device: DisplayDevice<Frame> } | { kind: 'hat-e'; device: DisplayDevice<IndexedFrame> };

export type CreateServerOptions = {
  /** The validated configuration (`loadServerConfig`). */
  config: ServerConfig;
  /** The real clock (`createHostClock`) or, in the E2E tests, a fake clock. */
  clock: Clock;
  /** Default: `systemTimers()`. A test with a fake clock gives timers on the same monotonic time. */
  timers?: Timers;
  /** The jitter of the scheduler and of the retry backoff (card 2.7), in `[0, 1)`. Default: `Math.random`. */
  random?: () => number;
  /** Default: `info`. */
  logLevel?: LogLevel;
  /** Default: stdout (journald reads it on the Pi). */
  logDestination?: LoggerOptions['destination'];
  /** Default: the widgets of `@magicdashboard/widgets`. */
  registry?: WidgetRegistry;
  /**
   * Default: the mock providers of each capability of the registry (`mock:<capability>`, `:minimal`,
   * `:error`, `:slow`) [PROPOSED, ADR-0018] and the real providers of `@magicdashboard/providers`
   * (card 2.8). The system provider (card 1.26) is always added: it is a part of the server, not
   * an option.
   */
  providers?: (timers: Timers) => readonly AnyProvider[];
  /**
   * A fixed `NetworkStatus` (tests). Default: in production on Linux, the network monitor of
   * card 2.4 on `/proc/net/route`, `os.networkInterfaces()` and `/sys/class/net`; else the
   * development `NetworkStatus` (always online), so `pnpm dev:server` runs on macOS [PROPOSED, ADR-0018].
   */
  network?: NetworkStatus;
  /** Only for tests: the network monitor of card 2.4 with these sources, in each environment. */
  networkSources?: NetworkSources;
  /**
   * The `TimeSync` that the system provider reads. Default: the clock (`isWallTimeSynced`), which
   * reads the `TimeSync` of the host clock, so the two never disagree.
   */
  timeSync?: TimeSync;
  /**
   * The `TimeSync` of the clock that tells when it becomes synced (card 2.3): `start()` watches
   * it after `scheduler.start()` and publishes `time.synced`; `stop()` stops it. Default: none
   * (no `time.synced`), as with the development `TimeSync` and the fake clock.
   */
  timeSyncWatch?: TimeSyncWatch;
  /** Default: the `version` of the `package.json` of the server. */
  version?: string;
  /** Only for tests: the host name and the network interfaces of the system provider. Default: `node:os`. */
  systemHost?: SystemHost;
  /** Default: the system DNS. */
  resolver?: Resolver;
  /**
   * TEST ONLY (card 2.17) [PROPOSED, ADR-0018]: the transport of each provider, for its requests
   * and for the downloads of its images (a fake network that a test can cut). Default: the
   * `createHttpClient` of card 1.17 (HTTPS to the manifest hosts only). The configuration and the
   * environment cannot set it: only code that calls `createServer` can.
   */
  http?: (provider: AnyProvider) => HttpClient;
  /** Default: no buttons (ADR-0008): no events and no GPIO process. */
  buttons?: ButtonInput;
  /**
   * The command of a button event, or `null` for no command. The assignment is configuration
   * that does not exist yet (ADR-0008); the default gives `null` for each event.
   */
  buttonCommand?: (event: ButtonEvent) => Command | null;
  /** The folder of the SPI lock. Default: `/run/magicdashboard` in production, `dataDir` in development. */
  lockDir?: string;
  /** For the tests of the lock: the pid of this process and the liveness check. */
  lock?: { pid?: number; isAlive?: (pid: number) => boolean };
  /**
   * Runs after the store is open and migrated (under the lock) and before the settings service
   * reads the dashboards. `pnpm dev:server` saves its example dashboard here [PROPOSED, ADR-0018].
   * The welcome dashboard (card 1.27) is made after the seed, only if the store is still empty.
   */
  seed?: (store: Store) => Promise<void>;
  /** Only for tests: the store format and its migrations (a migration that fails). */
  storeFormat?: { current: number; migrations: StoreFormatMigrations };
  /**
   * The folder with one folder for each widget, whose `assets/` files `GET /api/assets/:hash`
   * serves. Default: the `src` folder of `@magicdashboard/widgets` [PROPOSED, ADR-0018].
   */
  widgetsDir?: string;
  /**
   * Only for tests (card 3.4): the helper runner and the file access check of the HAT (E) adapter
   * with the profile `hat-e` (a fake helper, no process). Default: the real helper and `node:fs`.
   */
  hatE?: Pick<HatEAdapterOptions, 'run' | 'access'>;
};

/**
 * The parts of the server. `api` is the HTTP API of card 1.25 (Fastify): `start()` makes it listen
 * on `config.bindHost`:`config.port`, and tests can call `api.inject()` without a port.
 */
export type Server = {
  readonly config: ServerConfig;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly bus: EventBus;
  readonly store: Store;
  readonly settings: DeviceSettingsService;
  readonly dispatch: CommandDispatcher;
  readonly snapshots: SnapshotStore;
  readonly scheduler: Scheduler;
  readonly images: ImageCache;
  readonly coordinator: RefreshCoordinator<Frame> | RefreshCoordinator<IndexedFrame>;
  readonly registry: WidgetRegistry;
  readonly providers: ProviderSet;
  /** The temporary status dashboard of `device.showStatus` (card 1.26). */
  readonly statusScreen: StatusScreen;
  /** Makes the welcome dashboard again when the last dashboard is deleted (card 1.27). */
  readonly welcome: WelcomeKeeper;
  readonly device: DisplayDevice<Frame> | DisplayDevice<IndexedFrame>;
  /** The PNG of the file profile, or the preview of the frame on the panel with the profile `hat-e`. */
  readonly framePath: string;
  /** The HTTP API (card 1.25). It listens after `start()`; `inject()` works before. */
  readonly api: FastifyInstance;
  /** The address of the HTTP server after `start()` (with the real port when `config.port` is 0), else `null`. */
  address(): { host: string; port: number } | null;
  /**
   * Activates the first dashboard of the order if no dashboard is active (with an empty store,
   * the welcome dashboard that `createServer` made), then starts the
   * coordinator, the scheduler and the buttons, and last the HTTP server listens. If the
   * coordinator, the scheduler or the HTTP server cannot start, the server stops (and releases
   * the lock) and the promise rejects. If the buttons cannot start, the server logs a warning
   * and runs without them (they are optional). `GET /api/health` gives 200 only after `start()`.
   */
  start(): Promise<void>;
  /**
   * The clean stop (SIGTERM): the HTTP server closes first (the SSE streams end, the requests in
   * progress end), then the buttons and the scheduler stop, the coordinator ends the
   * operation in progress and puts the display to sleep, the image cache writes its index, and
   * the lock is released last. Each step runs also when an earlier step fails; then the promise
   * rejects with the first error, after the lock release. A second call gives the same promise.
   */
  stop(): Promise<void>;
};

/**
 * The composition root of the server (card 1.24). It is the only place that makes the instances
 * (no Singletons) and connects them, in this order:
 * 1. the logger (its first line has the `bootId` of the clock) and the bus;
 * 2. the SPI lock (one process for the display), before the store, so that two processes never
 *    migrate the same `dataDir`;
 * 3. the JSON store: the backup → migrate runner of card 1.14. A migration that fails leaves the
 *    files equal to the backup, the lock is released and `createServer` rejects: nothing starts;
 * 4. the seed, then the welcome dashboard if the store is still empty (card 1.27);
 * 5. the image cache, the snapshot store, the scheduler (whose `maxAgeMsOf` the snapshot store
 *    reads through a late binding), the device settings, the welcome keeper (after the settings),
 *    the command dispatcher (the settings service dispatches through a late binding) and the
 *    coordinator with the device of `config.profile`: the file device, or the HAT (E) device with
 *    the helper adapter of card 3.2 (card 3.4); only the coordinator has the adapter.
 * 6. the HTTP API (card 1.25), which listens only in `start()`.
 * It installs no signal handler: the entry (`run.ts`) calls `stop()` at SIGTERM.
 */
export async function createServer(options: CreateServerOptions): Promise<Server> {
  const { config, clock } = options;
  const timers = options.timers ?? systemTimers();
  const logger = createLogger({ clock, level: options.logLevel ?? 'info', ...(options.logDestination === undefined ? {} : { destination: options.logDestination }) });
  logger.info(
    { bootId: clock.bootId(), monotonicMs: clock.monotonicNow(), environment: config.environment, profile: config.profile, simulateHatE: config.simulateHatE, dataDir: config.dataDir },
    'server starting',
  );

  const lockDir = options.lockDir ?? (config.environment === 'production' ? PRODUCTION_LOCK_DIR : config.dataDir);
  const lock: SpiLock = await acquireSpiLock({ dir: lockDir, ...options.lock });

  try {
    const registry = options.registry ?? defaultRegistry;
    const { store, migrated } = await openJsonStore({ dataDir: config.dataDir, widgets: registry, ...(options.storeFormat === undefined ? {} : { format: options.storeFormat }) });
    if (migrated) logger.info('store migrated (backup in dataDir/backup)');
    if (options.seed !== undefined) await options.seed(store);
    // First boot (card 1.27): with no dashboard after the seed, the welcome dashboard. The settings
    // service reads it below, and `start()` activates it through `dashboard.activate`.
    if (await putWelcomeDashboardIfEmpty({ dashboards: store.dashboards, registry, clock })) logger.info('the store has no dashboard: the welcome dashboard was made');

    const bus = createEventBus({ onSubscriberError: createSubscriberErrorReporter(logger) });
    const networkSources = options.networkSources ?? (config.environment === 'production' && process.platform === 'linux' ? linuxNetworkSources : undefined);
    const networkMonitor = options.network === undefined && networkSources !== undefined ? createNetworkMonitor({ sources: networkSources, bus, timers, clock, logger }) : undefined;
    const network = options.network ?? networkMonitor ?? createDevelopmentNetworkStatus();
    const systemProvider = createSystemProvider({
      network,
      timeSync: options.timeSync ?? { isSynced: () => clock.isWallTimeSynced() },
      clock,
      version: options.version ?? (await readServerVersion()),
      adminUrl: adminUrlOf(config),
      ...(options.systemHost === undefined ? {} : { host: options.systemHost }),
    });
    const providers = createProviderSet([
      ...(options.providers ?? ((t) => [...mockProviders(capabilitiesOf(registry), { timers: t, now: () => clock.wallNow() }), ...realProviders]))(timers),
      systemProvider,
    ]);
    const resolver = options.resolver ?? createSystemResolver();
    const httpFor = (provider: AnyProvider, httpLogger: Logger) =>
      options.http?.(provider) ?? createHttpClient({ manifest: provider.manifest, resolver, timers, logger: httpLogger });
    const imageHttp = new Map(providers.providers.map((provider) => [provider.manifest.id as string, { hosts: provider.manifest.hosts, http: httpFor(provider, logger) }]));

    const images = await openImageCache({
      dataDir: config.dataDir,
      rasterize: resvgRasterize,
      providerOf: (id) => imageHttp.get(id),
      dataSchemaOf: (id) => providers.dataSchemaOf(id),
      logger,
      clock,
    });

    // The snapshot store reads `maxAgeMsOf` of the scheduler, and the scheduler records into the
    // snapshot store: the scheduler is made second, and the store reads it through this binding.
    // Before `scheduler.start()` the answer is `undefined` (no stale timer); `start()` replans and
    // calls `rescheduleStaleTimers()`.
    const late: { scheduler?: Scheduler; dispatcher?: CommandDispatcher } = {};
    const snapshots = createSnapshotStore({ repository: store.snapshots, bus, clock, timers, maxAgeMsOf: (key) => late.scheduler?.maxAgeMsOf(key) });

    // The settings service dispatches commands, and the handlers call the settings service: the
    // dispatcher is made after the service, which calls it through this binding.
    const dispatch: CommandDispatcher = (input, source) => {
      if (late.dispatcher === undefined) return Promise.resolve({ ok: false, code: 'failed', message: 'the dispatcher is not ready' });
      return late.dispatcher(input, source);
    };
    const settings = createDeviceSettingsService({ repository: store.deviceSettings, dashboards: store.dashboards, bus, dispatch, systemTimeZone: readSystemTimeZone });
    // After the settings service: its reaction to `dashboard.changed` must start first.
    const welcome = createWelcomeKeeper({ dashboards: store.dashboards, registry, clock, bus, settings, dispatch, logger });
    // The temporary status dashboard: only the coordinator and the scheduler see it (through the
    // readers below); the API, the store and the settings never do.
    const statusScreen = createStatusScreen({ bus, timers, activeDashboardId: () => settings.get().activeDashboardId });
    late.dispatcher = createServerDispatcher({ handlers: createCommandHandlers({ settings, bus, statusScreen }), bus, logger });
    const activeDashboardId = () => statusScreen.activeId() ?? settings.get().activeDashboardId;

    // One list for the coordinator and the preview: Satori keeps its parsed fonts for the identity of the list.
    const fonts = await loadFonts();
    const assetsFor = (instance: WidgetInstance): Assets => ({
      resolve: images.resolverFor(instance),
      local: (file) => {
        throw new Error(`the local asset "${file}" of a widget is not served yet`);
      },
    });

    // The one display (ADR-0012, AGENTS.md rules 5 and 6): only the coordinator gets the adapter.
    const display: ServerDevice =
      config.profile === 'hat-e'
        ? { kind: 'hat-e', device: hatEDevice({ python: config.python, fast: config.hatEFast, partial: config.hatEPartial === true, ...options.hatE }) }
        : { kind: 'file', device: fileDevice({ path: join(config.dataDir, FRAME_FILE), simulateHatE: config.simulateHatE }) };
    const { device } = display;
    if (display.kind === 'hat-e') {
      logger.info({ python: config.python, hatEFast: config.hatEFast, hatEPartial: config.hatEPartial === true }, 'display: the HAT (E) panel through the Python helper');
      if (config.simulateHatE) logger.warn('simulateHatE has no effect with the profile hat-e: the panel always has the 180 s policy');
    }

    const random = options.random ?? Math.random;
    const quotaGates = createQuotaGates({ clock, counters: store.quotaCounters, logger });
    const scheduler = createScheduler({
      clock,
      timers,
      random,
      bus,
      logger,
      network,
      dashboards: () => [...store.dashboards.list(), ...statusScreen.list()],
      activeDashboardId,
      registry,
      providers: providers.catalog,
      providerOf: (id) => providers.providerOf(id),
      // No vault and no connections until ADR-0006 (AGENTS.md rule 14): no credential, empty configuration.
      runtimeFor: ({ provider, logger: jobLogger }) => ({ config: {}, http: httpFor(provider, jobLogger) }),
      snapshots,
      images,
      minIntervalMs: device.profile.refreshPolicy.minIntervalMs,
      worksOffline: (id) => id === SYSTEM_PROVIDER_ID,
      quotaGateFor: (providerId, connectionId, quota) => quotaGates.gateFor(providerId, connectionId, quota),
      retry: { random },
    });
    late.scheduler = scheduler;

    const coordinatorOptions: Omit<CoordinatorOptions<Frame>, 'device'> = {
      clock,
      timers,
      bus,
      logger,
      lastRefresh: store.lastRefresh,
      dashboards: { get: (id) => statusScreen.get(id) ?? store.dashboards.get(id) },
      settings,
      snapshots,
      registry,
      providers: providers.catalog,
      fonts,
      rasterize: resvgRasterize,
      assetsFor,
    };
    let coordinator: RefreshCoordinator<Frame> | RefreshCoordinator<IndexedFrame>;
    let panelPreview: PanelPreviewFile | null = null;
    if (display.kind === 'hat-e') {
      const hatECoordinator = createCoordinator({ ...coordinatorOptions, device: display.device });
      coordinator = hatECoordinator;
      // The PNG of the frame on the panel, for a person who reads `frame.png` (card 3.4).
      panelPreview = createPanelPreviewFile({ path: join(config.dataDir, FRAME_FILE), bus, lastPresentedFrame: () => hatECoordinator.lastPresentedFrame(), logger });
    } else {
      coordinator = createCoordinator({ ...coordinatorOptions, device: display.device });
    }

    // The editor build (card 1.28): `config.editorDir`, else the `dist` of `@magicdashboard/editor`.
    const editorDir = config.editorDir ?? defaultEditorDir();
    const editor = await loadEditorFiles(editorDir);
    if (editor === null) logger.warn({ editorDir }, 'the editor is not built: the server serves only the API');

    let health: HealthStatus = 'starting';
    const api: Api = createApi({
      allowedHosts: config.allowedHosts,
      clock,
      logger,
      logLevel: options.logLevel ?? 'info',
      bus,
      store,
      settings,
      welcome,
      dispatch,
      snapshots,
      network,
      scheduler,
      images,
      coordinator,
      registry,
      providers,
      fonts,
      rasterize: resvgRasterize,
      assetsFor,
      widgetAssets: await loadWidgetAssets(options.widgetsDir ?? defaultWidgetsSourceDir()),
      editor,
      health: () => health,
    });
    let listening = false;
    let stopTimeSyncWatch: (() => void) | undefined;

    const buttons = options.buttons ?? createNoButtonInput();
    const buttonCommand = options.buttonCommand ?? (() => null);

    let stopping: Promise<void> | undefined;
    const stop = (): Promise<void> => {
      stopping ??= (async () => {
        logger.info('server stopping');
        // Each step runs, also when an earlier step fails: the display sleeps and the lock is
        // released last in all cases. The first error rejects the promise after the last step.
        const errors: unknown[] = [];
        const step = async (name: string, action: () => unknown): Promise<void> => {
          try {
            await action();
          } catch (error) {
            errors.push(error);
            logger.error({ err: error, step: name }, 'a stop step failed');
          }
        };
        health = 'stopping';
        // The HTTP server first: no new command or write reaches the parts that stop after it.
        await step('http', () => api.app.close());
        await step('buttons', () => buttons.stop());
        await step('time sync', () => stopTimeSyncWatch?.());
        await step('status screen', () => statusScreen.stop());
        await step('network monitor', () => networkMonitor?.stop());
        await step('scheduler', () => scheduler.stop());
        await step('coordinator', () => coordinator.stop());
        await step('requests in flight', () => scheduler.settled());
        await step('panel preview', async () => {
          panelPreview?.stop();
          await panelPreview?.settled();
        });
        await step('snapshots', () => snapshots.stop());
        await step('welcome', async () => {
          welcome.stop();
          await welcome.settled();
        });
        await step('settings', async () => {
          settings.stop();
          await settings.settled();
        });
        await step('image cache', () => images.flush());
        await step('lock', () => lock.release());
        if (errors.length > 0) {
          logger.error({ failedSteps: errors.length }, 'server stopped with errors');
          throw errors[0];
        }
        logger.info('server stopped');
      })();
      return stopping;
    };

    const startButtons = (): void => {
      buttons.start((event) => {
        const command = buttonCommand(event);
        if (command === null) {
          logger.debug({ button: event.button, kind: event.kind }, 'button event without a command');
          return;
        }
        void dispatch(command, 'button').then((result) => {
          if (!result.ok) logger.warn({ button: event.button, kind: event.kind, code: result.code }, 'button command rejected');
        });
      });
    };

    const start = async (): Promise<void> => {
      // The open gap of cards 1.18 and 1.23: dashboards exist but none is active (a crash between
      // the delete of the active dashboard and its reaction, or a failed dispatch). The system
      // emits the command; the handler saves the dashboard only if none is active (AGENTS.md rule 8).
      const current = settings.get();
      const first = current.dashboardOrder[0];
      if (current.activeDashboardId === null && first !== undefined) {
        const result = await dispatch({ type: 'dashboard.activate', id: first }, 'system');
        if (!result.ok) logger.warn({ code: result.code, dashboardId: first }, 'the start-up activation of the first dashboard failed');
      }
      try {
        await coordinator.start();
      } catch (error) {
        logger.fatal({ err: error }, 'the display cannot start');
        await stop().catch(() => undefined);
        throw error;
      }
      statusScreen.start();
      // The first sample of the network before the scheduler reads it (card 2.4).
      networkMonitor?.start();
      try {
        scheduler.start();
      } catch (error) {
        logger.fatal({ err: error }, 'the scheduler cannot start');
        await stop().catch(() => undefined);
        throw error;
      }
      // After `scheduler.start()`: the scheduler and the snapshot store already listen to `time.synced`.
      if (options.timeSyncWatch !== undefined) {
        const wasSynced = clock.isWallTimeSynced();
        stopTimeSyncWatch = options.timeSyncWatch.watch({
          timers,
          onSynced: () => {
            logger.info({ wallTime: clock.wallNow().toISOString() }, 'time synced');
            bus.publish({ type: 'time.synced' });
          },
          warn: (message, error) => logger.warn(error === undefined ? {} : { err: error }, message),
        });
        if (!wasSynced && !clock.isWallTimeSynced()) logger.warn('the wall-clock time is not synced: no provider request and no data age until time.synced');
      }
      // The buttons are optional (AGENTS.md rule 4): the server runs without them.
      try {
        startButtons();
      } catch (error) {
        logger.warn({ err: error }, 'the buttons cannot start: the server runs without buttons');
      }
      try {
        await api.app.listen({ host: config.bindHost, port: config.port });
        listening = true;
      } catch (error) {
        logger.fatal({ err: error, host: config.bindHost, port: config.port }, 'the HTTP server cannot listen');
        await stop().catch(() => undefined);
        throw error;
      }
      health = 'ok';
      const where = api.app.server.address();
      logger.info(
        { bootId: clock.bootId(), activeDashboardId: settings.get().activeDashboardId, framePath: join(config.dataDir, FRAME_FILE), address: where },
        'server started',
      );
    };

    return {
      config,
      clock,
      logger,
      bus,
      store,
      settings,
      dispatch,
      snapshots,
      scheduler,
      images,
      coordinator,
      registry,
      providers,
      statusScreen,
      welcome,
      device,
      framePath: join(config.dataDir, FRAME_FILE),
      api: api.app,
      address: () => {
        const where = listening ? api.app.server.address() : null;
        return where !== null && typeof where === 'object' ? { host: where.address, port: where.port } : null;
      },
      start,
      stop,
    };
  } catch (error) {
    logger.fatal({ err: error }, 'start-up failed: the server does not start');
    await lock.release();
    throw error;
  }
}
