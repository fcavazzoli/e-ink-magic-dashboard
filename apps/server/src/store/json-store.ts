import { join } from 'node:path';

import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Dashboard, Snapshot, SnapshotKey } from '@magicdashboard/types';
import type { z } from 'zod';

import { createWriteQueue, nodeStoreFs, readTextIfExists, syncFolder, writeFileAtomic, type StoreFs } from './atomic-file.js';
import {
  dashboardsFileSchema,
  describeIssues,
  deviceSettingsFileSchema,
  lastRefreshFileSchema,
  metaFileSchema,
  quotaCountersFileSchema,
  snapshotsFileSchema,
} from './file-schemas.js';
import { CURRENT_DASHBOARD_SCHEMA_VERSION, migrateDashboard, type DashboardMigrations } from './migrate-dashboard.js';
import type {
  DashboardRepository,
  DeviceSettings,
  DeviceSettingsRepository,
  LastRefresh,
  LastRefreshRepository,
  QuotaCount,
  QuotaCounterRepository,
  SnapshotRepository,
  Store,
} from './repositories.js';
import { StoreError } from './store-error.js';

/** The format version of the store files that this code writes (in `meta.json`). */
export const CURRENT_STORE_FORMAT_VERSION = 1;

/**
 * The files of the store, all in `dataDir` [PROPOSED, ADR-0018]. `quota-counters.json` (card 2.7)
 * is a new optional file of format 1: a store without it has no counts, so it needs no
 * migration [PROPOSED, ADR-0018].
 */
export const STORE_FILES = {
  meta: 'meta.json',
  dashboards: 'dashboards.json',
  deviceSettings: 'device-settings.json',
  snapshots: 'snapshots.json',
  lastRefresh: 'last-refresh.json',
  quotaCounters: 'quota-counters.json',
} as const;

type DataFileName = Exclude<(typeof STORE_FILES)[keyof typeof STORE_FILES], typeof STORE_FILES.meta>;
const dataFileNames: readonly DataFileName[] = [STORE_FILES.dashboards, STORE_FILES.deviceSettings, STORE_FILES.snapshots, STORE_FILES.lastRefresh, STORE_FILES.quotaCounters];
const allFileNames: readonly string[] = [STORE_FILES.meta, ...dataFileNames];

/** The folder of the copy that the runner makes before a migration, and its marker. */
export const BACKUP_FOLDER = 'backup';
export const BACKUP_PENDING_MARKER = 'migration-pending.json';

/** The parsed JSON of each data file that exists. */
export type RawStoreFiles = Partial<Record<DataFileName, unknown>>;

/**
 * Migrations of the store format: the entry `n` changes the files of format `n - 1` into
 * format `n`. There are none yet: format 1 is the first one.
 */
export type StoreFormatMigrations = Readonly<Record<number, (files: RawStoreFiles) => RawStoreFiles>>;

export type OpenJsonStoreOptions = {
  /** The folder of the store files. The runner makes it if it does not exist. */
  dataDir: string;
  /** The widget registry: the runner applies the widget migrations (ADR-0011). */
  widgets: WidgetRegistry;
  /** Default: `node:fs/promises`. */
  fs?: StoreFs;
  /** Default: the format of this code. The tests inject a format and its migrations. */
  format?: { current: number; migrations: StoreFormatMigrations };
};

export type OpenJsonStoreResult = {
  store: Store;
  /** `true` when the runner migrated data (it made a backup first). */
  migrated: boolean;
};

const toText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const parseJson = (path: string, text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new StoreError(path, `the file is not valid JSON (${error instanceof Error ? error.message : String(error)}). The server does not reset the data: repair the file or restore a backup.`, { cause: error });
  }
};

const validate = <T>(path: string, schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new StoreError(path, `the file is not valid: ${describeIssues(result.error)}. The server does not reset the data: repair the file or restore a backup.`);
  }
  return result.data;
};

/**
 * If a migration stopped after the backup (the marker is there), the live files can be half
 * migrated. This puts the files of the backup back (and removes the live files that the backup
 * does not have), then removes the marker. The migration then runs again from the start.
 */
const restorePendingBackup = async (fs: StoreFs, dataDir: string): Promise<boolean> => {
  const backupDir = join(dataDir, BACKUP_FOLDER);
  const markerPath = join(backupDir, BACKUP_PENDING_MARKER);
  const markerText = await readTextIfExists(fs, markerPath);
  if (markerText === undefined) return false;
  const marker = parseJson(markerPath, markerText);
  const markerFiles = typeof marker === 'object' && marker !== null ? (marker as { files?: unknown }).files : undefined;
  const files = Array.isArray(markerFiles) ? (markerFiles as unknown[]) : undefined;
  if (
    files === undefined ||
    !files.every((name): name is string => typeof name === 'string' && allFileNames.includes(name)) ||
    !files.includes(STORE_FILES.meta)
  ) {
    throw new StoreError(markerPath, 'the marker of an interrupted migration is not valid. Restore the files of the backup folder by hand, then remove the marker.');
  }
  for (const name of allFileNames) {
    if (files.includes(name)) {
      const text = await readTextIfExists(fs, join(backupDir, name));
      if (text === undefined) throw new StoreError(join(backupDir, name), 'the backup of an interrupted migration does not have this file.');
      await writeFileAtomic(fs, join(dataDir, name), text);
    } else {
      await fs.rm(join(dataDir, name), { force: true });
    }
  }
  // The removals must be durable before the marker goes: else a power cut can bring back a
  // removed file (for example a file of the new format) next to the restored files.
  await syncFolder(fs, dataDir);
  await fs.rm(markerPath, { force: true });
  // A marker that comes back after a power cut would roll back the writes after this start-up.
  await syncFolder(fs, backupDir);
  return true;
};

/**
 * Copies the files that exist now to `<dataDir>/backup/` (each one atomically), then writes the
 * marker. A copy that is not complete has no marker, and the live files did not change yet.
 */
const writeBackup = async (fs: StoreFs, dataDir: string, texts: ReadonlyMap<string, string>): Promise<void> => {
  const backupDir = join(dataDir, BACKUP_FOLDER);
  await fs.mkdir(backupDir, { recursive: true });
  for (const name of allFileNames) {
    const text = texts.get(name);
    if (text === undefined) await fs.rm(join(backupDir, name), { force: true });
    else await writeFileAtomic(fs, join(backupDir, name), text);
  }
  await writeFileAtomic(fs, join(backupDir, BACKUP_PENDING_MARKER), toText({ files: [...texts.keys()] }));
};

/**
 * Replaces the file with `value`. `commit` updates the memory: it runs when the new file is in
 * place, also if the `fsync` of the folder after the rename fails (then the promise rejects, but
 * the memory and the file stay equal).
 */
type Write = (value: unknown, commit: () => void) => Promise<void>;

/** A store file with one write at a time. */
const jsonFile = (fs: StoreFs, path: string) => {
  const enqueue = createWriteQueue();
  return {
    /** Runs `task` after the previous writes; `write` replaces the file atomically. */
    update: <T>(task: (write: Write) => Promise<T>): Promise<T> =>
      enqueue(() => task((value, commit) => writeFileAtomic(fs, path, toText(value), commit))),
  };
};

/** A deep copy, so that a caller that changes an object later does not change the memory of the store. */
const copy = <T>(value: T): T => structuredClone(value);

const createDashboardRepository = (fs: StoreFs, path: string, initial: readonly Dashboard[]): DashboardRepository => {
  let dashboards = initial;
  const file = jsonFile(fs, path);
  return {
    list: () => copy(dashboards),
    get: (id) => {
      const found = dashboards.find((dashboard) => dashboard.id === id);
      return found === undefined ? undefined : copy(found);
    },
    put: (input) => {
      const dashboard = copy(input);
      return file.update(async (write) => {
        const index = dashboards.findIndex((saved) => saved.id === dashboard.id);
        const next = index === -1 ? [...dashboards, dashboard] : dashboards.map((saved, i) => (i === index ? dashboard : saved));
        await write({ dashboards: next }, () => {
          dashboards = next;
        });
      });
    },
    delete: (id) =>
      file.update(async (write) => {
        const next = dashboards.filter((dashboard) => dashboard.id !== id);
        if (next.length === dashboards.length) return false;
        await write({ dashboards: next }, () => {
          dashboards = next;
        });
        return true;
      }),
  };
};

/** A store file with one record (or `null` before the first `set`). */
const createRecordRepository = <T>(fs: StoreFs, path: string, initial: T | null) => {
  let current = initial;
  const file = jsonFile(fs, path);
  return {
    get: (): T | null => copy(current),
    set: (input: T) => {
      const value = copy(input);
      return file.update(async (write) => {
        await write(value, () => {
          current = value;
        });
      });
    },
  };
};

type StoredSnapshot = Omit<Snapshot, 'seq'>;

/**
 * The part of a snapshot that makes a write of the file necessary (see `SnapshotRepository`).
 * Not `observedAt`: a provider has no source for it, so the scheduler sets it to the time of
 * each request (card 1.9). Only the `code` of `lastError`: its message can change on each attempt.
 */
const durablePart = (snapshot: StoredSnapshot): string =>
  JSON.stringify([snapshot.providerId, snapshot.capabilityId, snapshot.value?.dataHash ?? null, snapshot.lastError?.code ?? null]);

const toStored = (snapshot: Snapshot): StoredSnapshot => ({
  key: snapshot.key,
  providerId: snapshot.providerId,
  capabilityId: snapshot.capabilityId,
  value: snapshot.value,
  lastAttemptAt: snapshot.lastAttemptAt,
  lastError: snapshot.lastError,
});

const createSnapshotRepository = (fs: StoreFs, path: string, initial: readonly StoredSnapshot[]): SnapshotRepository => {
  // After a restart, `seq` starts again at 0: the scheduler of the new process assigns new
  // numbers, and no response of the old process can arrive [PROPOSED, ADR-0018].
  const memory = new Map<SnapshotKey, Snapshot>(initial.map((stored) => [stored.key, { ...stored, seq: 0 }]));
  const onDisk = new Map<SnapshotKey, string>(initial.map((stored) => [stored.key, durablePart(stored)]));
  const file = jsonFile(fs, path);
  return {
    get: (key) => memory.get(key),
    list: () => [...memory.values()],
    save: (snapshot) => {
      memory.set(snapshot.key, snapshot);
      // The comparison runs in the queue, after the previous writes: it sees what is on disk.
      return file.update(async (write) => {
        const stored = [...memory.values()].map(toStored);
        if (stored.every((item) => onDisk.get(item.key) === durablePart(item))) return { written: false };
        await write({ snapshots: stored }, () => {
          for (const item of stored) onDisk.set(item.key, durablePart(item));
        });
        return { written: true };
      });
    },
  };
};

const createQuotaCounterRepository = (fs: StoreFs, path: string, initial: readonly (QuotaCount & { group: string })[]): QuotaCounterRepository => {
  let counts = new Map<string, QuotaCount>(initial.map(({ group, month, used }) => [group, { month, used }]));
  const file = jsonFile(fs, path);
  return {
    get: (group) => copy(counts.get(group)),
    change: (group, decide) =>
      file.update(async (write) => {
        const next = decide(copy(counts.get(group)));
        if (next === undefined) return undefined;
        const value = copy(next);
        const nextCounts = new Map(counts).set(group, value);
        await write({ counters: [...nextCounts].map(([key, count]) => ({ group: key, ...count })) }, () => {
          counts = nextCounts;
        });
        return copy(value);
      }),
  };
};

/**
 * Opens the JSON store in `dataDir` (ADR-0004 as changed by the owner, 2026-12-05; card 1.14).
 * Start-up order:
 * 1. If a migration stopped after its backup, put the backup back.
 * 2. Read `meta.json`. No store files: a new store (format of this code). A format newer than
 *    the code, or data files without `meta.json`, stop start-up with a `StoreError`.
 * 3. Read and migrate all files in memory: the store format, then each dashboard
 *    (`schemaVersion`, then the widget migrations of each instance), then validate them.
 * 4. Only if something changed: copy the files to `backup/` (with a marker), write the changed
 *    files atomically, write `meta.json` last, then remove the marker.
 * A file that is not valid JSON or not valid data stops start-up with a `StoreError` that names
 * the file. The store never resets data.
 */
export const openJsonStore = async (options: OpenJsonStoreOptions): Promise<OpenJsonStoreResult> => {
  const fs = options.fs ?? nodeStoreFs;
  const format = options.format ?? { current: CURRENT_STORE_FORMAT_VERSION, migrations: {} };
  const { dataDir } = options;
  const pathOf = (name: string) => join(dataDir, name);

  await fs.mkdir(dataDir, { recursive: true });
  await restorePendingBackup(fs, dataDir);

  const texts = new Map<string, string>();
  for (const name of allFileNames) {
    const text = await readTextIfExists(fs, pathOf(name));
    if (text !== undefined) texts.set(name, text);
  }

  const metaPath = pathOf(STORE_FILES.meta);
  const metaText = texts.get(STORE_FILES.meta);
  let formatVersion: number;
  if (metaText === undefined) {
    const present = dataFileNames.filter((name) => texts.has(name));
    if (present.length > 0) {
      throw new StoreError(metaPath, `the file is missing, but other store files exist (${present.join(', ')}). The server cannot know their format version: restore meta.json or a backup.`);
    }
    formatVersion = format.current;
  } else {
    formatVersion = validate(metaPath, metaFileSchema, parseJson(metaPath, metaText)).formatVersion;
    if (formatVersion > format.current) {
      throw new StoreError(
        metaPath,
        `the store has format version ${formatVersion}, but this code supports up to ${format.current}. Install a newer version of the server, or restore a backup.`,
      );
    }
  }

  let raw: RawStoreFiles = {};
  for (const name of dataFileNames) {
    const text = texts.get(name);
    if (text !== undefined) raw[name] = parseJson(pathOf(name), text);
  }
  const formatChanged = formatVersion < format.current;
  for (let next = formatVersion + 1; next <= format.current; next++) {
    const step = format.migrations[next];
    if (step === undefined) throw new StoreError(metaPath, `there is no migration of the store format to version ${next}`);
    try {
      raw = step(raw);
    } catch (error) {
      throw new StoreError(metaPath, `the migration of the store format to version ${next} failed`, { cause: error });
    }
  }

  const dashboardsPath = pathOf(STORE_FILES.dashboards);
  let dashboardsChanged = false;
  const dashboards =
    raw[STORE_FILES.dashboards] === undefined
      ? []
      : validate(dashboardsPath, dashboardsFileSchema, raw[STORE_FILES.dashboards]).dashboards.map((item, index) => {
          const result = migrateDashboard(item, index, {
            file: dashboardsPath,
            widgets: options.widgets,
            currentSchemaVersion: CURRENT_DASHBOARD_SCHEMA_VERSION,
            migrations: {} satisfies DashboardMigrations,
          });
          if (result.changed) dashboardsChanged = true;
          return result.dashboard;
        });
  const repeated = dashboards.find((dashboard, index) => dashboards.findIndex((other) => other.id === dashboard.id) !== index);
  if (repeated !== undefined) throw new StoreError(dashboardsPath, `the file is not valid: the dashboard id "${repeated.id}" is repeated.`);

  const optional = <T>(name: DataFileName, schema: z.ZodType<T>): T | null =>
    raw[name] === undefined ? null : validate(pathOf(name), schema, raw[name]);
  const deviceSettings: DeviceSettings | null = optional(STORE_FILES.deviceSettings, deviceSettingsFileSchema);
  const lastRefresh: LastRefresh | null = optional(STORE_FILES.lastRefresh, lastRefreshFileSchema);
  const snapshots = (optional(STORE_FILES.snapshots, snapshotsFileSchema)?.snapshots ?? []) as StoredSnapshot[];
  const quotaCounters = optional(STORE_FILES.quotaCounters, quotaCountersFileSchema)?.counters ?? [];

  const migrated = formatChanged || dashboardsChanged;
  if (migrated) {
    await writeBackup(fs, dataDir, texts);
    if (formatChanged) {
      for (const name of dataFileNames) {
        if (name === STORE_FILES.dashboards) continue;
        if (raw[name] === undefined) await fs.rm(pathOf(name), { force: true });
        else await writeFileAtomic(fs, pathOf(name), toText(raw[name]));
      }
    }
    await writeFileAtomic(fs, dashboardsPath, toText({ dashboards }));
    await writeFileAtomic(fs, metaPath, toText({ formatVersion: format.current }));
    await fs.rm(join(dataDir, BACKUP_FOLDER, BACKUP_PENDING_MARKER), { force: true });
    await syncFolder(fs, join(dataDir, BACKUP_FOLDER));
  } else if (metaText === undefined) {
    await writeFileAtomic(fs, metaPath, toText({ formatVersion: format.current }));
  }

  return {
    migrated,
    store: {
      dashboards: createDashboardRepository(fs, dashboardsPath, dashboards),
      deviceSettings: createRecordRepository<DeviceSettings>(fs, pathOf(STORE_FILES.deviceSettings), deviceSettings) satisfies DeviceSettingsRepository,
      lastRefresh: createRecordRepository<LastRefresh>(fs, pathOf(STORE_FILES.lastRefresh), lastRefresh) satisfies LastRefreshRepository,
      snapshots: createSnapshotRepository(fs, pathOf(STORE_FILES.snapshots), snapshots),
      quotaCounters: createQuotaCounterRepository(fs, pathOf(STORE_FILES.quotaCounters), quotaCounters),
    },
  };
};
