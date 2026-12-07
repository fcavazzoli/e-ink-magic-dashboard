import type { Dashboard, DashboardId, Snapshot, SnapshotKey } from '@magicdashboard/types';

// The repositories of the server (ADR-0004, card 1.14). The rest of the server uses only these
// interfaces, so the store can change later (the owner chose JSON files for now, 2026-12-05).

/** The persisted device settings (card 1.18 applies the defaults when nothing is saved) [PROPOSED, ADR-0018]. */
export type DeviceSettings = {
  activeDashboardId: DashboardId | null;
  dashboardOrder: DashboardId[];
  locale: string; // BCP 47
  timeZone: string; // IANA
};

/** The end of the last refresh, for the cooldown after a restart of the process (card 1.22b). */
export type LastRefresh = { bootId: string; endMono: number };

// The repositories copy the objects that they get and give: a caller that changes an object
// later does not change the store. If a write rejects only because the `fsync` of the folder
// after the rename failed, the new file is in place and the memory shows it too.

export type DashboardRepository = {
  /** All the dashboards, in the order in which they were first saved. */
  list(): readonly Dashboard[];
  get(id: DashboardId): Dashboard | undefined;
  /** Adds the dashboard or replaces the one with the same id. Resolves when the data is on disk. */
  put(dashboard: Dashboard): Promise<void>;
  /** Resolves `false` if no dashboard has this id. */
  delete(id: DashboardId): Promise<boolean>;
};

export type DeviceSettingsRepository = {
  /** `null` when no settings were ever saved. */
  get(): DeviceSettings | null;
  set(settings: DeviceSettings): Promise<void>;
};

export type LastRefreshRepository = {
  /** `null` when no refresh was ever saved. */
  get(): LastRefresh | null;
  set(lastRefresh: LastRefresh): Promise<void>;
};

/**
 * The snapshots (one for each `SnapshotKey`). To reduce the writes to the SD card, the memory
 * is the current state and the file is written only when the durable part changes: the data
 * (`dataHash`), the `code` of `lastError`, the provider or the capability. A save that changes
 * only `observedAt`, `fetchedAt`, `lastAttemptAt`, `seq` or the message of `lastError` stays in
 * memory until the next write [PROPOSED, ADR-0018].
 */
export type SnapshotRepository = {
  get(key: SnapshotKey): Snapshot | undefined;
  list(): readonly Snapshot[];
  /**
   * Keeps the snapshot in memory at once, then writes the file if the durable part changed.
   * Resolves `{ written }`. If the write fails, the snapshot stays in memory, the promise
   * rejects, and the next save writes again.
   */
  save(snapshot: Snapshot): Promise<{ written: boolean }>;
};

/** The monthly quota count of one `(provider, connection)` (card 2.7). `month` is a UTC month, `YYYY-MM`. */
export type QuotaCount = { month: string; used: number };

/**
 * The monthly quota counters (card 2.7), one for each `(provider, connection)` group. Each
 * change is written to the file before its promise resolves, so a unit that a request took is on
 * disk before the request starts, and the count stays after a restart [PROPOSED, ADR-0018].
 */
export type QuotaCounterRepository = {
  get(group: string): QuotaCount | undefined;
  /**
   * Runs `decide` in the write queue of the file (after the previous changes, so two calls never
   * see the same count) with the saved count of `group`. A returned count is written and then
   * resolved; `undefined` writes nothing and resolves `undefined`. If the write fails, the
   * memory does not change and the promise rejects.
   */
  change(group: string, decide: (current: QuotaCount | undefined) => QuotaCount | undefined): Promise<QuotaCount | undefined>;
};

export type Store = {
  dashboards: DashboardRepository;
  deviceSettings: DeviceSettingsRepository;
  lastRefresh: LastRefreshRepository;
  snapshots: SnapshotRepository;
  quotaCounters: QuotaCounterRepository;
};
