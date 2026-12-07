import { createHash } from 'node:crypto';

import { canonicalJson } from '@magicdashboard/capabilities';
import type { ProviderResult, Timers } from '@magicdashboard/sdk/provider';
import type { CapabilityId, Clock, ProviderId, Snapshot, SnapshotKey } from '@magicdashboard/types';

import type { EventBus, Unsubscribe } from '../bus/event-bus.js';
import type { SnapshotRepository } from '../store/repositories.js';

/** `dataHash`: the sha256 (hex) of the canonical JSON of the data [PROPOSED, ADR-0018]. */
export const dataHashOf = (data: unknown): string => createHash('sha256').update(canonicalJson(data)).digest('hex');

/** The result of one provider request, as the scheduler (card 1.21) gives it. */
export type RequestOutcome = {
  key: SnapshotKey;
  providerId: ProviderId;
  capabilityId: CapabilityId;
  /** The scheduler assigns it for each key. A response with a lower `seq` than the saved one is ignored. */
  seq: number;
  /** The result of `runProvider` (the data is already validated against the capability schema). */
  result: ProviderResult<unknown>;
};

export type RecordResult =
  /** The `seq` was lower than the saved one: nothing changed, nothing was published. */
  | { status: 'ignored' }
  /** The snapshot is in memory; `written` tells if `snapshots.json` was written (ADR-0018, SD card wear). */
  | { status: 'saved'; written: boolean };

export type SnapshotStoreOptions = {
  repository: SnapshotRepository;
  bus: EventBus;
  clock: Clock;
  /** The timer port of `@magicdashboard/sdk/provider` (the same port as the provider `http`). */
  timers: Timers;
  /**
   * The smallest `freshness.maxAgeMs` of the widgets that use the key, or `undefined` when no
   * widget uses it (then there is no stale timer). The composition root gives `maxAgeMsOf` of the
   * scheduler (from `planKeys`, the one source of this value). When its answer changes, call
   * `rescheduleStaleTimers()`.
   */
  maxAgeMsOf: (key: SnapshotKey) => number | undefined;
};

export type SnapshotStore = {
  get(key: SnapshotKey): Snapshot | undefined;
  list(): readonly Snapshot[];
  /**
   * Records the result of one request. The memory and the events change before the promise
   * resolves; the promise resolves when the file write (if one is necessary) ends. If the write
   * fails, the snapshot stays in memory, the events are published, and the promise rejects.
   */
  record(outcome: RequestOutcome): Promise<RecordResult>;
  /**
   * Stale as `toSlotState` sees it (card 2.14, for `GET /api/health`): the key has a `lastError`, a
   * `snapshot.stale` with no success after it, or (with a synced clock) an age over `maxAgeMs`.
   * `false` for a key with no snapshot.
   */
  isStale(key: SnapshotKey): boolean;
  /** Sets the stale timers again, for example after a change of the dashboards (`maxAgeMsOf`). */
  rescheduleStaleTimers(): void;
  /**
   * Cancels the timers and stops the reaction to `time.synced`. A `record()` after `stop()` (a
   * response that was in flight) still saves the snapshot, but publishes no event and sets no timer.
   */
  stop(): void;
};

/**
 * The snapshot store of card 1.19 (architecture §5 and §6, step 7), on the snapshot repository
 * of the JSON store (card 1.14), which decides when `snapshots.json` is written.
 *
 * - A success sets `observedAt`, `fetchedAt` and `lastAttemptAt` to the wall-clock time of the
 *   record (a provider has no source for `observedAt`, card 1.9) [PROPOSED, ADR-0018] and clears
 *   `lastError`. With the same `dataHash`, the stored data object stays (no new data write).
 * - A failure keeps the value and saves `lastError` and `lastAttemptAt`.
 * - A `seq` lower than the saved one changes nothing.
 * - `snapshot.updated` only when the hash changed or the key goes from stale back to fresh.
 * - `snapshot.stale` when the age is more than `maxAgeMsOf(key)`, through a timer on the
 *   monotonic time: the wall-clock age is converted into a monotonic wait when the value is
 *   written (or, for a snapshot from disk, when the store starts or the clock becomes synced).
 *   A later wall-clock jump does not change the wait. Never with an unsynced clock. A success
 *   recorded with an unsynced clock gets its `fetchedAt` and `observedAt` again at `time.synced`,
 *   from its monotonic age [PROPOSED, ADR-0018].
 * - A failure that makes a fresh value stale also publishes `snapshot.stale`; with an unsynced
 *   clock, only at `time.synced` [PROPOSED, ADR-0018].
 *   `snapshot.stale` is published at most one time until the next success.
 * No Singleton: the composition root makes one instance and injects it.
 */
export function createSnapshotStore(options: SnapshotStoreOptions): SnapshotStore {
  const { repository, bus, clock, timers, maxAgeMsOf } = options;
  /** The monotonic time of the last successful request of each key (the age 0 of its value). */
  const fetchedMono = new Map<SnapshotKey, number>();
  const cancels = new Map<SnapshotKey, () => void>();
  /**
   * The keys for which `snapshot.stale` was published since their last success. A snapshot read
   * from disk with a `lastError` is already stale at start-up: it counts as published, so the
   * store publishes nothing for it, with a synced or an unsynced clock.
   */
  const notified = new Set<SnapshotKey>(
    repository
      .list()
      .filter((snapshot) => snapshot.value !== null && snapshot.lastError !== null)
      .map((snapshot) => snapshot.key),
  );
  /** The keys whose last success was recorded with an unsynced clock: their `fetchedAt` is not true. */
  const unsyncedFetch = new Set<SnapshotKey>();
  let stopped = false;

  const cancelTimer = (key: SnapshotKey) => {
    cancels.get(key)?.();
    cancels.delete(key);
  };

  /** The monotonic time after which the value is stale (its age is more than `maxAgeMs`). */
  const staleAfter = (key: SnapshotKey): number | undefined => {
    const anchor = fetchedMono.get(key);
    const maxAgeMs = maxAgeMsOf(key);
    return anchor === undefined || maxAgeMs === undefined ? undefined : anchor + maxAgeMs;
  };

  /** Stale as `toSlotState` sees it: a `lastError`, or (with a synced clock) an age over `maxAgeMs`. */
  const isStale = (snapshot: Snapshot): boolean => {
    if (snapshot.lastError !== null || notified.has(snapshot.key)) return true;
    const limit = staleAfter(snapshot.key);
    return clock.isWallTimeSynced() && limit !== undefined && clock.monotonicNow() > limit;
  };

  const publishStale = (key: SnapshotKey) => {
    notified.add(key);
    cancelTimer(key);
    bus.publish({ type: 'snapshot.stale', key });
  };

  const arm = (key: SnapshotKey) => {
    cancelTimer(key);
    if (stopped) return;
    const snapshot = repository.get(key);
    if (snapshot?.value == null || snapshot.lastError !== null || notified.has(key)) return;
    const limit = staleAfter(key);
    if (limit === undefined) return;
    // "More than maxAgeMs": the first stale moment is 1 ms after the limit.
    const wait = Math.max(0, limit + 1 - clock.monotonicNow());
    cancels.set(
      key,
      timers.after(wait, () => {
        cancels.delete(key);
        // With an unsynced clock the age cannot be measured; `time.synced` sets the timer again.
        if (!clock.isWallTimeSynced() || notified.has(key)) return;
        publishStale(key);
      }),
    );
  };

  /**
   * Gives a monotonic anchor to the snapshots that have none (read from disk): the wall-clock
   * age now, converted one time into monotonic time. Only with a synced clock.
   */
  const anchorFromWallClock = () => {
    if (!clock.isWallTimeSynced()) return;
    const wallMs = clock.wallNow().getTime();
    const monoMs = clock.monotonicNow();
    for (const snapshot of repository.list()) {
      if (snapshot.value === null || fetchedMono.has(snapshot.key)) continue;
      const fetchedMs = Date.parse(snapshot.value.fetchedAt);
      if (Number.isNaN(fetchedMs)) continue;
      fetchedMono.set(snapshot.key, monoMs - Math.max(0, wallMs - fetchedMs));
    }
  };

  /**
   * Writes again the times of the successes recorded with an unsynced clock, from their monotonic
   * anchor and the synced wall-clock time, so that `toSlotState` measures the same age as the store.
   * Only the times change, so `snapshots.json` is not written (ADR-0018, SD card wear).
   */
  const correctUnsyncedTimes = () => {
    const wallMs = clock.wallNow().getTime();
    const monoMs = clock.monotonicNow();
    for (const key of unsyncedFetch) {
      const snapshot = repository.get(key);
      const anchor = fetchedMono.get(key);
      if (snapshot?.value == null || anchor === undefined) continue;
      const at = new Date(wallMs - Math.max(0, monoMs - anchor)).toISOString();
      const { fetchedAt } = snapshot.value;
      const corrected: Snapshot = {
        ...snapshot,
        value: { ...snapshot.value, observedAt: at, fetchedAt: at },
        // The last attempt was the success itself: it has the same time.
        lastAttemptAt: snapshot.lastAttemptAt === fetchedAt ? at : snapshot.lastAttemptAt,
      };
      // A failed write is written again by the next save (card 1.14).
      repository.save(corrected).catch(() => undefined);
    }
    unsyncedFetch.clear();
  };

  const rescheduleStaleTimers = () => {
    anchorFromWallClock();
    for (const key of notified) {
      // A larger `maxAgeMs` can make a stale value fresh again: then it needs a timer again.
      const snapshot = repository.get(key);
      const limit = staleAfter(key);
      if (snapshot?.lastError === null && (limit === undefined || clock.monotonicNow() <= limit)) notified.delete(key);
    }
    for (const snapshot of repository.list()) arm(snapshot.key);
  };

  const unsubscribe: Unsubscribe = bus.subscribe('time.synced', () => {
    correctUnsyncedTimes();
    // A failure with an unsynced clock published nothing: publish it now.
    for (const snapshot of repository.list()) {
      if (snapshot.value !== null && snapshot.lastError !== null && !notified.has(snapshot.key)) publishStale(snapshot.key);
    }
    rescheduleStaleTimers();
  });
  rescheduleStaleTimers();

  return {
    get: (key) => repository.get(key),
    list: () => repository.list(),
    async record(outcome) {
      // No `await` before `save`: the `seq` check and the save are one step, so two responses
      // cannot both pass the check with an old state.
      const { key, providerId, capabilityId, seq, result } = outcome;
      const previous = repository.get(key);
      if (previous !== undefined && seq < previous.seq) return { status: 'ignored' };
      const at = clock.wallNow().toISOString();
      const events: Array<'snapshot.updated' | 'snapshot.stale'> = [];
      let next: Snapshot;
      if (result.ok) {
        const dataHash = dataHashOf(result.data);
        const old = previous?.value ?? null;
        const changed = old === null || old.dataHash !== dataHash;
        const wasStale = previous !== undefined && old !== null && isStale(previous);
        next = {
          key,
          providerId,
          capabilityId,
          value: changed
            ? { data: result.data, dataHash, observedAt: at, fetchedAt: at }
            : { data: old.data, dataHash, observedAt: at, fetchedAt: at },
          lastAttemptAt: at,
          lastError: null,
          seq,
        };
        fetchedMono.set(key, clock.monotonicNow());
        if (clock.isWallTimeSynced()) unsyncedFetch.delete(key);
        else unsyncedFetch.add(key);
        notified.delete(key);
        if (changed || wasStale) events.push('snapshot.updated');
      } else {
        const value = previous?.value ?? null;
        next = { key, providerId, capabilityId, value, lastAttemptAt: at, lastError: result.error, seq };
        // Never with an unsynced clock (card 1.19); `time.synced` publishes it. The check is "not
        // published yet", not the age: a value can be older than `maxAgeMs` before its timer runs.
        if (clock.isWallTimeSynced() && value !== null && previous?.lastError === null && !notified.has(key)) events.push('snapshot.stale');
      }
      const saving = repository.save(next);
      if (stopped) events.length = 0;
      for (const type of events) {
        if (type === 'snapshot.stale') publishStale(key);
        else bus.publish({ type, key });
      }
      arm(key);
      const { written } = await saving;
      return { status: 'saved', written };
    },
    isStale: (key) => {
      const snapshot = repository.get(key);
      return snapshot !== undefined && isStale(snapshot);
    },
    rescheduleStaleTimers,
    stop() {
      stopped = true;
      unsubscribe();
      for (const key of [...cancels.keys()]) cancelTimer(key);
    },
  };
}
