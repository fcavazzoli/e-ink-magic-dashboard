// The fake clock is a test double: tests import it from ./clock/fake-clock.js, not from here.
export { createSystemClock } from './clock/index.js';
export type { SystemClockOptions, TimeSync } from './clock/index.js';
export { createDevelopmentTimeSync } from './clock/time-sync.js';
export type { TimeSyncWatch, TimeSyncWatchOptions } from './clock/time-sync.js';
export { TIMESYNCD_MARKER, TIME_SYNC_POLL_MS, TIME_SYNC_WARN_AFTER_MS, createSystemdTimeSync, markerPresentAt } from './clock/systemd-time-sync.js';
export type { SystemdTimeSyncOptions } from './clock/systemd-time-sync.js';
export { createDevelopmentNetworkStatus } from './network/network-status.js';
export type { NetworkStatus } from './network/network-status.js';
export { createEventBus } from './bus/event-bus.js';
export type {
  EventBus,
  EventBusOptions,
  EventHandler,
  EventOf,
  EventType,
  SubscriberError,
  Unsubscribe,
} from './bus/event-bus.js';
export { createLogger } from './logger/logger.js';
export type { LogFields, LogFn, LogLevel, Logger, LoggerOptions } from './logger/logger.js';
export { REDACTED, createRedactor, redactUrl } from './logger/redact.js';
export type { Redactor, RedactorOptions } from './logger/redact.js';
export { serializeRequest } from './logger/request-serializer.js';
export type { RequestLike, SerializedRequest } from './logger/request-serializer.js';
export { createSubscriberErrorReporter } from './logger/subscriber-errors.js';
// The provider `http` (card 1.17). The test-only loopback client (./http/loopback.js) is not exported.
export { HTTP_MAX_REDIRECTS, HTTP_MAX_RESPONSE_BYTES, HTTP_TIMEOUT_MS } from './http/client.js';
export type { HttpClientOptions } from './http/client.js';
export { HttpClientError } from './http/errors.js';
export type { HttpFailure } from './http/errors.js';
export { createHttpClient } from './http/http-client.js';
export { createSystemResolver } from './http/resolver.js';
export type { ResolvedAddress, Resolver } from './http/resolver.js';
// The JSON store (card 1.14): repositories behind interfaces, atomic writes, the migration runner.
export { BACKUP_FOLDER, BACKUP_PENDING_MARKER, CURRENT_STORE_FORMAT_VERSION, STORE_FILES, openJsonStore } from './store/json-store.js';
export type { OpenJsonStoreOptions, OpenJsonStoreResult, RawStoreFiles, StoreFormatMigrations } from './store/json-store.js';
export { CURRENT_DASHBOARD_SCHEMA_VERSION } from './store/migrate-dashboard.js';
export type { StoreFile, StoreFs } from './store/atomic-file.js';
export { StoreError } from './store/store-error.js';
export type {
  DashboardRepository,
  DeviceSettings,
  DeviceSettingsRepository,
  LastRefresh,
  LastRefreshRepository,
  SnapshotRepository,
  Store,
} from './store/repositories.js';
// The device settings (card 1.18): active dashboard, order, locale and time zone.
export { DEFAULT_LOCALE, UnknownDashboardError, createDeviceSettingsService, readSystemTimeZone } from './settings/device-settings-service.js';
export type { DeviceSettingsService, DeviceSettingsServiceOptions, Dispatch } from './settings/device-settings-service.js';
// The command handlers and the server dispatcher (card 1.23). The dispatcher itself is in `core`.
export { createCommandHandlers } from './commands/command-handlers.js';
export type { CommandHandlersOptions } from './commands/command-handlers.js';
export { createServerDispatcher } from './commands/server-dispatcher.js';
export type { ServerDispatcherOptions } from './commands/server-dispatcher.js';
// The snapshot store (card 1.19): snapshots, `snapshot.updated` and the `snapshot.stale` timer.
export { createSnapshotStore, dataHashOf } from './snapshots/snapshot-store.js';
export type { RecordResult, RequestOutcome, SnapshotStore, SnapshotStoreOptions } from './snapshots/snapshot-store.js';
// The on-demand scheduler (card 1.21): the keys of the active dashboard, their intervals and the quota warnings.
export { QUOTA_MONTH_MS, SCHEDULER_MARGIN_EXTRA_MS, SCHEDULER_MIN_INTERVAL_MS, planKeys, quotaSpacingMs } from './scheduler/plan.js';
export type { PlanDeps, PlannedKey, SchedulePlan, ScheduleWarning } from './scheduler/plan.js';
export { SCHEDULER_JITTER_MS, SCHEDULER_MAX_TIMER_MS, createScheduler } from './scheduler/scheduler.js';
export type { ProviderRuntime, Scheduler, SchedulerOptions } from './scheduler/scheduler.js';
// The executor of the refresh coordinator (card 1.22b): the only module that touches the display.
export { COORDINATOR_FAILURE_REASONS, createCoordinator } from './coordinator/coordinator.js';
export type { CoordinatorOptions, RefreshCoordinator } from './coordinator/coordinator.js';
// The composition root (card 1.24): the config, the clock of the host, the SPI lock, the buttons and `createServer`.
export { createDevelopmentClock, createHostClock } from './clock/host-clock.js';
export type { DevelopmentClockOptions, HostClockOptions } from './clock/host-clock.js';
export { CONFIG_ENV, CONFIG_PATH_ENV, ConfigError, DEFAULT_CONFIG_PATH, DEFAULT_PYTHON, SERVER_PROFILES, loadServerConfig } from './config/server-config.js';
export type { LoadServerConfigOptions, ServerConfig, ServerEnvironment, ServerProfile } from './config/server-config.js';
export { PRODUCTION_LOCK_DIR, SPI_LOCK_FILE, SpiLockError, acquireSpiLock, processIsAlive } from './lock/spi-lock.js';
export type { AcquireSpiLockOptions, SpiLock, SpiLockFs } from './lock/spi-lock.js';
export { createNoButtonInput } from './buttons/button-input.js';
export type { ButtonEvent, ButtonInput } from './buttons/button-input.js';
export { capabilitiesOf, createProviderSet } from './providers/provider-set.js';
export type { ProviderSet } from './providers/provider-set.js';
// The system provider and the status screen of `device.showStatus` (card 1.26).
export { SYSTEM_PROVIDER_ID, adminUrlOf, createSystemProvider, lanAddresses, readServerVersion, systemProviderManifest } from './providers/system-provider.js';
export type { SystemHost, SystemProviderOptions } from './providers/system-provider.js';
export { STATUS_DASHBOARD_ID, STATUS_SCREEN_MS, createStatusScreen, statusDashboard } from './system/status-screen.js';
export type { StatusScreen, StatusScreenOptions } from './system/status-screen.js';
// The welcome dashboard when there is no dashboard (card 1.27).
export { WELCOME_DASHBOARD_ID, WELCOME_INSTANCE_ID, createWelcomeKeeper, putWelcomeDashboardIfEmpty, welcomeDashboard } from './system/welcome-dashboard.js';
export type { WelcomeDashboardOptions, WelcomeKeeper, WelcomeKeeperOptions } from './system/welcome-dashboard.js';
export { FRAME_FILE, createServer } from './server.js';
export type { CreateServerOptions, Server } from './server.js';
export { STOP_SIGNALS, runServer } from './run.js';
export type { RunServerOptions, StopSignal } from './run.js';
// The HTTP API (card 1.25): Fastify, SSE, Host/Origin checks, JSON only, limits.
export { API_BODY_LIMIT, DESTRUCTIVE_COMMAND_TYPES, createApi } from './api/app.js';
export type { Api, ApiOptions } from './api/app.js';
export { createHealthCollector, healthReport } from './health/health.js';
export type { AreaStatus, DurationMetric, HealthCollector, HealthReport, HealthStatus, Metrics, SlotHealth, SlotHealthStatus } from './health/health.js';
export { API_RATE_LIMIT, API_RATE_MAX_CLIENTS, API_RATE_WINDOW_MS, createRateLimiter } from './api/rate-limit.js';
export type { RateDecision, RateLimiter } from './api/rate-limit.js';
export { WIDGET_ASSET_MEDIA_TYPES, defaultWidgetsSourceDir, loadWidgetAssets } from './api/widget-assets.js';
export type { WidgetAsset, WidgetAssetIndex } from './api/widget-assets.js';
