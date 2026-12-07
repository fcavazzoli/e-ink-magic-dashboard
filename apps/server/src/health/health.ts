import type { CoordinatorState } from '@magicdashboard/core';
import type { Clock, DisplayFailureKind, Snapshot, SnapshotKey, SlotErrorCode } from '@magicdashboard/types';

import type { EventBus, Unsubscribe } from '../bus/event-bus.js';
import type { NetworkStatus } from '../network/network-status.js';

// Health per area and metrics (card 2.14, RFP §14) [PROPOSED, ADR-0018, row "Health and metrics"].
// The collector subscribes to the bus and counts; `healthReport` is a pure function of the
// collector, the ports and the snapshots at the time of the request.

/** The liveness of the process: `GET /api/health` gives 200 only for `ok` (update.sh, the artifact check). */
export type HealthStatus = 'starting' | 'ok' | 'stopping';

/** The status of one area: `ok`, `degraded` (it works, with a problem) or `down` (it does not work). */
export type AreaStatus = 'ok' | 'degraded' | 'down';

/** The duration metric of one operation (render or refresh). The durations are of the successful runs only. */
export type DurationMetric = {
  /** The runs since the start of the process, successful or not. */
  readonly count: number;
  readonly failures: number;
  readonly lastMs: number | null;
  readonly maxMs: number | null;
  /** The mean of the successful runs, rounded to the millisecond. */
  readonly meanMs: number | null;
};

export type Metrics = {
  /** The render of a frame: Satori, resvg, `toPalette`, hash and `encode`. */
  readonly render: DurationMetric;
  /** The refresh of the panel: one `adapter.present()` (on the HAT (E): init, transfer, BUSY, sleep). */
  readonly refresh: DurationMetric;
  /** The failed presents by kind (BUSY, SPI and GPIO, other), and the failed `sleep()` calls. */
  readonly displayFailures: Readonly<Record<DisplayFailureKind, number>> & { readonly sleep: number };
};

/** The status of one snapshot key: the same rules as `SlotState` (stale = expired, or the last request failed; `SnapshotStore.isStale`). */
export type SlotHealthStatus = 'loading' | 'ok' | 'stale' | 'error';

export type SlotHealth = {
  readonly key: string;
  readonly providerId: string;
  readonly capabilityId: string;
  readonly status: SlotHealthStatus;
  /** The wall-clock time of the last successful request (`fetchedAt`), or `null`. */
  readonly lastUpdateAt: string | null;
  readonly lastAttemptAt: string | null;
  /** The code of the error of the last request, never its text (AGENTS.md rule 9). */
  readonly errorCode: SlotErrorCode | null;
};

export type HealthReport = {
  /** The liveness of the process, as before card 2.14. */
  readonly status: HealthStatus;
  readonly areas: {
    readonly server: { readonly status: HealthStatus; readonly uptimeMs: number };
    readonly network: { readonly status: AreaStatus; readonly online: boolean };
    readonly providers: { readonly status: AreaStatus; readonly slots: number; readonly ok: number; readonly stale: number; readonly error: number; readonly loading: number };
    readonly display: {
      readonly status: AreaStatus | 'starting';
      /** The state of the refresh coordinator. */
      readonly state: CoordinatorState['name'];
      /** The last refresh (successful or not) since the start: its result, its age on the monotonic clock and the reason of a failure. */
      readonly lastRefresh: { readonly ok: boolean; readonly ageMs: number; readonly reason: string | null } | null;
    };
  };
  /** One entry for each snapshot key that a planned widget uses, sorted by key. */
  readonly slots: readonly SlotHealth[];
  readonly metrics: Metrics;
};

type DurationCounter = { count: number; failures: number; lastMs: number | null; maxMs: number | null; okRuns: number; totalMs: number };

const newCounter = (): DurationCounter => ({ count: 0, failures: 0, lastMs: null, maxMs: null, okRuns: 0, totalMs: 0 });

const add = (counter: DurationCounter, ok: boolean, durationMs: number) => {
  counter.count += 1;
  if (!ok) {
    counter.failures += 1;
    return;
  }
  counter.okRuns += 1;
  counter.totalMs += durationMs;
  counter.lastMs = durationMs;
  counter.maxMs = Math.max(counter.maxMs ?? 0, durationMs);
};

const metricOf = (counter: DurationCounter): DurationMetric => ({
  count: counter.count,
  failures: counter.failures,
  lastMs: counter.lastMs,
  maxMs: counter.maxMs,
  meanMs: counter.okRuns === 0 ? null : Math.round(counter.totalMs / counter.okRuns),
});

export type HealthCollector = {
  metrics(): Metrics;
  /** The last `refresh.completed` or `refresh.failed`: its result, its monotonic time and the reason of a failure. */
  lastRefresh(): { ok: boolean; atMono: number; reason: string | null } | null;
  stop(): void;
};

/** The `refresh.failed` reason of a failed `sleep()` (`COORDINATOR_FAILURE_REASONS.sleep`). */
const SLEEP_FAILED = 'sleep_failed';

/**
 * The collector of the metrics (card 2.14): it subscribes to the bus and keeps counters in memory
 * (they start again at 0 with the process). The times are on the monotonic clock (AGENTS.md rule 13).
 */
export function createHealthCollector(options: { bus: EventBus; clock: Pick<Clock, 'monotonicNow'> }): HealthCollector {
  const { bus, clock } = options;
  const render = newCounter();
  const refresh = newCounter();
  const failures: Record<DisplayFailureKind, number> & { sleep: number } = { busy: 0, spi: 0, other: 0, sleep: 0 };
  let last: { ok: boolean; atMono: number; reason: string | null } | null = null;

  const unsubscribes: Unsubscribe[] = [
    bus.subscribe('render.finished', (event) => add(render, event.ok, event.durationMs)),
    bus.subscribe('present.finished', (event) => {
      add(refresh, event.ok, event.durationMs);
      if (event.failure !== null) failures[event.failure.kind] += 1;
    }),
    bus.subscribe('refresh.completed', () => {
      last = { ok: true, atMono: clock.monotonicNow(), reason: null };
    }),
    bus.subscribe('refresh.failed', (event) => {
      if (event.reason === SLEEP_FAILED) failures.sleep += 1;
      last = { ok: false, atMono: clock.monotonicNow(), reason: event.reason };
    }),
  ];

  return {
    metrics: () => ({ render: metricOf(render), refresh: metricOf(refresh), displayFailures: { ...failures } }),
    lastRefresh: () => (last === null ? null : { ...last }),
    stop: () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
    },
  };
}

const slotStatusOf = (snapshot: Snapshot, stale: boolean): SlotHealthStatus => {
  if (snapshot.value === null) return snapshot.lastError === null ? 'loading' : 'error';
  return stale ? 'stale' : 'ok';
};

const slotOf = (snapshot: Snapshot, stale: boolean): SlotHealth => ({
  key: snapshot.key,
  providerId: snapshot.providerId,
  capabilityId: snapshot.capabilityId,
  status: slotStatusOf(snapshot, stale),
  lastUpdateAt: snapshot.value?.fetchedAt ?? null,
  lastAttemptAt: snapshot.lastAttemptAt,
  errorCode: snapshot.lastError?.code ?? null,
});

/**
 * The providers area: `ok` when no slot is stale or in error (also with no slot), `down` when
 * slots are stale or in error and no slot is ok, else `degraded`. A slot that is loading counts for nothing.
 */
const providersStatusOf = (counts: { ok: number; stale: number; error: number }): AreaStatus => {
  if (counts.stale + counts.error === 0) return 'ok';
  return counts.ok === 0 ? 'down' : 'degraded';
};

/**
 * The display area, from the coordinator state only: `starting` before it boots, `down` when it
 * is `DEGRADED` (it stopped to try) or `STOPPED`, `degraded` while it waits after a failure
 * (`RECOVERING`), else `ok`. Not from the last refresh: a retry whose frame is equal to the panel
 * is skipped with no `refresh.*` event, and the coordinator is then `IDLE` with a correct panel.
 */
const displayStatusOf = (state: CoordinatorState['name']): AreaStatus | 'starting' => {
  if (state === 'BOOTING') return 'starting';
  if (state === 'DEGRADED' || state === 'STOPPED') return 'down';
  if (state === 'RECOVERING') return 'degraded';
  return 'ok';
};

export type HealthSources = {
  process: HealthStatus;
  /** The monotonic time of the start of the process. */
  startedAtMono: number;
  clock: Pick<Clock, 'monotonicNow'>;
  network: NetworkStatus;
  snapshots: readonly Snapshot[];
  /** Stale as the snapshot store sees it (`SnapshotStore.isStale`). */
  isStale: (key: SnapshotKey) => boolean;
  /** The keys that a widget of a planned dashboard uses: an old snapshot of a removed widget is not shown. */
  isPlanned: (key: SnapshotKey) => boolean;
  coordinatorState: CoordinatorState['name'];
  collector: Pick<HealthCollector, 'metrics' | 'lastRefresh'>;
};

/** The body of `GET /api/health` (card 2.14): no secret, no error text, no credential (AGENTS.md rule 9). */
export function healthReport(sources: HealthSources): HealthReport {
  const nowMono = sources.clock.monotonicNow();
  const slots = sources.snapshots
    .filter((snapshot) => sources.isPlanned(snapshot.key))
    .map((snapshot) => slotOf(snapshot, sources.isStale(snapshot.key)))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const counts = { ok: 0, stale: 0, error: 0, loading: 0 };
  for (const slot of slots) counts[slot.status] += 1;
  const online = sources.network.isOnline();
  const last = sources.collector.lastRefresh();
  return {
    status: sources.process,
    areas: {
      server: { status: sources.process, uptimeMs: Math.max(0, nowMono - sources.startedAtMono) },
      network: { status: online ? 'ok' : 'down', online },
      providers: { status: providersStatusOf(counts), slots: slots.length, ...counts },
      display: {
        status: displayStatusOf(sources.coordinatorState),
        state: sources.coordinatorState,
        lastRefresh: last === null ? null : { ok: last.ok, ageMs: Math.max(0, nowMono - last.atMono), reason: last.reason },
      },
    },
    slots,
    metrics: sources.collector.metrics(),
  };
}
