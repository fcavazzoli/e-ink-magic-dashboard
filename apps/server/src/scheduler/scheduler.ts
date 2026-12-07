import { randomUUID } from 'node:crypto';

import type { ProviderCatalog } from '@magicdashboard/core';
import type { ProviderQuota } from '@magicdashboard/sdk/manifest';
import { runProvider, slotError, type AnyProvider, type HttpClient, type ProviderResult, type QuotaGate, type RetryOptions, type Timers } from '@magicdashboard/sdk/provider';
import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Clock, ConnectionId, Dashboard, DashboardId, ProviderId, SnapshotKey } from '@magicdashboard/types';

import type { EventBus, Unsubscribe } from '../bus/event-bus.js';
import type { ImageCache } from '../images/image-cache.js';
import type { Logger } from '../logger/logger.js';
import type { NetworkStatus } from '../network/network-status.js';
import type { SnapshotStore } from '../snapshots/snapshot-store.js';
import { planKeys, type PlannedKey, type SchedulePlan, type ScheduleWarning } from './plan.js';

/** The longest random wait before the request of an expired key at start-up, at `time.synced` and when the network comes back [PROPOSED, ADR-0018]. */
export const SCHEDULER_JITTER_MS = 30_000;

/**
 * The longest wait of one timer. A longer interval (a small monthly quota) waits in more than one
 * timer: Node runs a `setTimeout` of more than 2^31 − 1 ms (24.8 days) at once [PROPOSED, ADR-0018].
 */
export const SCHEDULER_MAX_TIMER_MS = 24 * 60 * 60 * 1000;

/**
 * The longest wait of a key after a failure with `retryAfterMs` (card 2.7). The wait comes from
 * the service (`Retry-After`) or from the quota (up to the next month): after this time the key
 * asks again, and a gate that still has no unit refuses without a request [PROPOSED, ADR-0018].
 */
export const SCHEDULER_MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

/** What a request of one provider needs, other than the provider: its configuration and its `http`. */
export type ProviderRuntime = { readonly config: unknown; readonly http: HttpClient };

export type SchedulerOptions = {
  clock: Pick<Clock, 'monotonicNow' | 'wallNow' | 'isWallTimeSynced'>;
  /** The timer port of `@magicdashboard/sdk/provider`; also the timeout of `runProvider`. */
  timers: Timers;
  /** A number in `[0, 1)` for the jitter. The composition root gives `Math.random`; tests give a fixed source. */
  random: () => number;
  bus: EventBus;
  logger: Logger;
  network: NetworkStatus;
  dashboards: () => readonly Dashboard[];
  activeDashboardId: () => DashboardId | null;
  registry: WidgetRegistry;
  providers: ProviderCatalog;
  /** The provider runtime (with its manifest and its `quota`), or `undefined` if it is not installed. */
  providerOf: (id: ProviderId) => AnyProvider | undefined;
  /**
   * The configuration and the `http` for one request. `logger` is the logger of the job (it has
   * the `jobId`): give it to `createHttpClient`, so the lines of the `http` also have the job id.
   * The vault and the connections are not built (ADR-0006 is Pending, AGENTS.md rule 14): the
   * composition root gives the configuration.
   */
  runtimeFor: (request: { provider: AnyProvider; connectionId: ConnectionId | undefined; logger: Logger }) => ProviderRuntime;
  snapshots: Pick<SnapshotStore, 'get' | 'record' | 'rescheduleStaleTimers'>;
  /** The image cache (card 1.20). `ingest` runs before `record`, so the first frame has the images. */
  images?: Pick<ImageCache, 'ingest'>;
  /** `refreshPolicy.minIntervalMs` of the display profile: the margin is this value + 30 s. */
  minIntervalMs: number;
  /** Default: `randomUUID`. */
  newJobId?: () => string;
  /**
   * The providers that need no network and no synced clock (the system provider of card 1.26).
   * Their keys are also requested offline and with an unsynced clock, at once (no jitter), and
   * they are due again at once at `network.changed` and `time.synced`, because their data
   * changes then [PROPOSED, ADR-0018]. Default: none.
   */
  worksOffline?: (id: ProviderId) => boolean;
  /**
   * The quota gate of a `(provider, connection)` (card 2.7): `runProvider` takes one unit before
   * each HTTP request. Default: no limit (the interval of the plan still follows the quota).
   */
  quotaGateFor?: (providerId: ProviderId, connectionId: ConnectionId | undefined, quota: ProviderQuota) => QuotaGate;
  /**
   * The retries of `runProvider` (card 2.7). Default: one attempt. Only for a provider that
   * declares `hosts`: a provider with no host (the mock providers, the system provider) cannot
   * reach a service, so a retry cannot change its answer [PROPOSED, ADR-0018].
   */
  retry?: RetryOptions;
};

export type Scheduler = {
  /** Reads the network and the clock, and requests the expired keys of the active dashboard with jitter. */
  start(): void;
  /**
   * Cancels the timers and stops the reactions to the bus. A request in flight is aborted (its
   * retries and backoff waits end, card 2.7); a success that arrives still records its result,
   * a failure that the stop caused records nothing.
   */
  stop(): void;
  /** The keys whose interval the quota made longer than the freshness needs (`schedule.warnings`, card 1.25). */
  warnings(): readonly ScheduleWarning[];
  /**
   * The smallest `maxAgeMs` of the widgets of the active dashboard that use the key: the
   * `maxAgeMsOf` of the snapshot store. The scheduler calls `rescheduleStaleTimers()` of the
   * store after each change of this answer. This direct call is a recorded deviation from
   * AGENTS.md rule 7 [PROPOSED, ADR-0018]: the store must read the new plan, and with an event
   * the order of the subscribers would decide if it reads the old one.
   */
  maxAgeMsOf(key: SnapshotKey): number | undefined;
  /** Resolves when the requests in flight (also the ones that they start) are complete. */
  settled(): Promise<void>;
};

/** How an expired key is requested when the timers are set again. */
type Mode = 'immediate' | 'jitter';

/**
 * The on-demand scheduler of card 1.21 (architecture §6, "Get data"):
 * - only the keys of the active dashboard are requested; inactive dashboards make no requests;
 * - one request for each key (two widgets with the same key share it), never two at a time;
 * - each key is requested again `intervalMs` after the end of its last attempt (success or
 *   failure; the retries of card 2.7 are in `runProvider`, inside one attempt of the key). A
 *   failure with `retryAfterMs` (a 429 with a long `Retry-After`, or a quota with no unit) makes
 *   the key wait at least that long;
 * - no requests while offline or while the clock is not synced; the timers stop and start again
 *   at `network.changed` and `time.synced`. Exception: the keys of a provider that needs no
 *   network (`worksOffline`, the system provider) are requested in all cases, and again at once
 *   at these two events;
 * - the expired keys are requested at once when a dashboard becomes active or a dashboard
 *   changes, and with a jitter of 0 to 30 s at start-up, at `time.synced` and when the network
 *   comes back (a key that waits for its jitter keeps that wait);
 * - the quota interval counts the keys of all the dashboards (see `planKeys`);
 * - each log line of a request has its `jobId`.
 * No Singleton: the composition root makes one instance and injects it.
 */
export function createScheduler(options: SchedulerOptions): Scheduler {
  const { clock, timers, random, bus, logger, network, snapshots, images } = options;
  const newJobId = options.newJobId ?? randomUUID;
  const quotaOf = (id: ProviderId) => options.providerOf(id)?.manifest.quota;
  const worksOffline = options.worksOffline ?? (() => false);

  let plan: SchedulePlan = { keys: new Map(), warnings: [] };
  /** The monotonic time of the end of the last attempt of each key (or its conversion from the snapshot). */
  const lastAttempt = new Map<SnapshotKey, number>();
  /** The monotonic time before which a key is not requested: the wait of the service or of the quota (card 2.7). */
  const notBefore = new Map<SnapshotKey, number>();
  const seqs = new Map<SnapshotKey, number>();
  const inFlight = new Set<SnapshotKey>();
  /**
   * The keys of a provider that needs no network whose request was in flight at a
   * `network.changed` or `time.synced`: that request read the old state, so the key is due again
   * at once when it ends.
   */
  const expiredInFlight = new Set<SnapshotKey>();
  const jobs = new Set<Promise<void>>();
  const cancels = new Map<SnapshotKey, () => void>();
  /** The keys whose timer is a jitter wait of an expired key. */
  const jittering = new Set<SnapshotKey>();
  let unsubscribes: Unsubscribe[] = [];
  let running = false;
  /** Aborts the provider runs in flight at `stop()`: their retries and backoff waits end (card 2.7). */
  let runs = new AbortController();

  const canPoll = () => running && network.isOnline() && clock.isWallTimeSynced();
  /** A key of a provider that needs no network is requested also offline and with an unsynced clock. */
  const canRequest = (planned: PlannedKey) => (worksOffline(planned.providerId) ? running : canPoll());

  const cancel = (key: SnapshotKey) => {
    cancels.get(key)?.();
    cancels.delete(key);
    jittering.delete(key);
  };
  const cancelAll = () => {
    for (const key of [...cancels.keys()]) cancel(key);
  };

  /**
   * The monotonic time when the key is due. A key with no attempt in this process uses the
   * `lastAttemptAt` of its snapshot (a wall-clock time, converted one time, only with a synced
   * clock); a key with no snapshot is due at once.
   */
  const dueAt = (planned: PlannedKey): number => {
    let anchor = lastAttempt.get(planned.key);
    if (anchor === undefined) {
      const attemptAt = snapshots.get(planned.key)?.lastAttemptAt;
      const attemptMs = attemptAt == null ? Number.NaN : Date.parse(attemptAt);
      // With an unsynced clock the wall-clock age is not known: the key is due at once (only a
      // key of a provider that needs no network can be requested then).
      if (Number.isNaN(attemptMs) || !clock.isWallTimeSynced()) return Number.NEGATIVE_INFINITY;
      const now = clock.monotonicNow();
      anchor = now - Math.max(0, clock.wallNow().getTime() - attemptMs);
      lastAttempt.set(planned.key, anchor);
    }
    return Math.max(anchor + planned.intervalMs, notBefore.get(planned.key) ?? Number.NEGATIVE_INFINITY);
  };

  const arm = (planned: PlannedKey, mode: Mode | 'keep') => {
    if (!canRequest(planned) || inFlight.has(planned.key)) {
      cancel(planned.key);
      return;
    }
    const wait = dueAt(planned) - clock.monotonicNow();
    // An expired key that already waits for its jitter keeps that wait, also in the 'immediate'
    // mode: a dashboard change in the jitter window must not request all the expired keys at once.
    if (wait <= 0 && jittering.has(planned.key)) return;
    cancel(planned.key);
    // No jitter for a provider that needs no network: it loads no external service.
    const jitter = wait <= 0 && mode === 'jitter' && !worksOffline(planned.providerId);
    const delay = wait > 0 ? Math.min(wait, SCHEDULER_MAX_TIMER_MS) : jitter ? Math.floor(random() * SCHEDULER_JITTER_MS) : 0;
    if (jitter) jittering.add(planned.key);
    cancels.set(
      planned.key,
      timers.after(delay, () => {
        cancels.delete(planned.key);
        jittering.delete(planned.key);
        const current = plan.keys.get(planned.key);
        if (current === undefined || !canRequest(current) || inFlight.has(planned.key)) return;
        // A long interval waits in more than one timer: not due yet, wait again.
        if (dueAt(current) > clock.monotonicNow()) {
          arm(current, 'keep');
          return;
        }
        const job = request(current).catch((error: unknown) => logger.error({ err: error, key: current.key }, 'provider request failed before it started'));
        jobs.add(job);
        void job.finally(() => jobs.delete(job));
      }),
    );
  };

  const request = async (planned: PlannedKey): Promise<void> => {
    const { key, providerId, connectionId, capability } = planned;
    inFlight.add(key);
    const seq = Math.max(seqs.get(key) ?? 0, snapshots.get(key)?.seq ?? 0) + 1;
    seqs.set(key, seq);
    const log = logger.child({ jobId: newJobId(), key, provider: providerId, capability: capability.id });
    const stopSignal = runs.signal;
    log.info('provider request started');
    try {
      const provider = options.providerOf(providerId);
      let result: ProviderResult<unknown>;
      if (provider === undefined) {
        log.warn('the provider is not installed');
        result = { ok: false, error: slotError('unknown') };
      } else {
        const runtime = options.runtimeFor({ provider, connectionId, logger: log });
        const quota = options.quotaGateFor?.(providerId, connectionId, provider.manifest.quota);
        result = await runProvider(provider, capability, {
          query: planned.query,
          config: runtime.config,
          http: runtime.http,
          timers,
          ...(quota === undefined ? {} : { quota }),
          ...(options.retry === undefined || provider.manifest.hosts.length === 0 ? {} : { retry: options.retry }),
          signal: stopSignal,
        });
        // A run that `stop()` cut short has no real result: nothing is recorded.
        if (!result.ok && stopSignal.aborted) {
          log.info('provider request stopped');
          return;
        }
        if (!result.ok && result.retryAfterMs !== undefined) notBefore.set(key, clock.monotonicNow() + Math.min(result.retryAfterMs, SCHEDULER_MAX_RETRY_AFTER_MS));
        else notBefore.delete(key);
      }
      if (result.ok && images !== undefined) {
        // A failure of the image cache must not lose a valid result: log it and record the data.
        try {
          const outcomes = await images.ingest({ providerId, capabilityId: capability.id, data: result.data });
          if (outcomes.length > 0) log.debug({ images: outcomes.map(({ status }) => status) }, 'images ingested');
        } catch (error) {
          log.error({ err: error }, 'image ingest failed; the result is recorded without the new images');
        }
      }
      const recorded = await snapshots.record({ key, providerId, capabilityId: capability.id, seq, result });
      if (result.ok) log.info({ status: recorded.status }, 'provider request done');
      else log.warn({ status: recorded.status, code: result.error.code }, 'provider request failed');
    } catch (error) {
      log.error({ err: error }, 'provider request: the result was not recorded');
    } finally {
      inFlight.delete(key);
      lastAttempt.set(key, expiredInFlight.delete(key) ? Number.NEGATIVE_INFINITY : clock.monotonicNow());
      // The job never rejects: an error of the timers here is logged (an unhandled rejection stops Node).
      try {
        const current = plan.keys.get(key);
        if (current !== undefined) arm(current, 'keep');
      } catch (error) {
        log.error({ err: error }, 'provider request: the next request of the key was not scheduled');
      }
    }
  };

  /** Reads the active dashboard again, sets the timers again, and tells the snapshot store. */
  const replan = (mode: Mode, expireOffline = false) => {
    const activeId = options.activeDashboardId();
    const all = options.dashboards();
    const active = activeId === null ? [] : all.filter((dashboard) => dashboard.id === activeId);
    // The quota counts the keys of all the dashboards, so a change of the active dashboard cannot use more than the quota.
    plan = planKeys(active, { registry: options.registry, providers: options.providers, quotaOf, minIntervalMs: options.minIntervalMs }, all);
    for (const key of [...cancels.keys()]) if (!plan.keys.has(key)) cancel(key);
    for (const planned of plan.keys.values()) {
      // The data of a provider that needs no network can change with the network and the clock.
      if (expireOffline && worksOffline(planned.providerId)) {
        if (inFlight.has(planned.key)) {
          expiredInFlight.add(planned.key);
        } else {
          cancel(planned.key);
          lastAttempt.set(planned.key, Number.NEGATIVE_INFINITY);
        }
      }
      // `arm` cancels the timer of a key that cannot be requested now.
      arm(planned, mode);
    }
    snapshots.rescheduleStaleTimers();
  };

  return {
    start() {
      if (running) return;
      running = true;
      unsubscribes = [
        bus.subscribe('dashboard.activated', () => replan('immediate')),
        bus.subscribe('dashboard.changed', () => replan('immediate')),
        bus.subscribe('dashboard.deleted', () => replan('immediate')),
        bus.subscribe('network.changed', () => replan('jitter', true)),
        bus.subscribe('time.synced', () => replan('jitter', true)),
      ];
      replan('jitter');
    },
    stop() {
      running = false;
      for (const unsubscribe of unsubscribes) unsubscribe();
      unsubscribes = [];
      cancelAll();
      runs.abort();
      runs = new AbortController();
    },
    warnings: () => plan.warnings,
    maxAgeMsOf: (key) => plan.keys.get(key)?.maxAgeMs,
    async settled() {
      while (jobs.size > 0) await Promise.allSettled([...jobs]);
    },
  };
}
