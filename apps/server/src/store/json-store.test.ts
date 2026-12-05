import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { defineWidget, z, type AnyWidget, type WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { CapabilityId, Dashboard, DashboardId, ProviderId, Snapshot, SnapshotKey } from '@magicdashboard/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { StoreFs } from './atomic-file.js';
import { BACKUP_FOLDER, BACKUP_PENDING_MARKER, openJsonStore, type StoreFormatMigrations } from './json-store.js';
import { StoreError } from './store-error.js';

let dataDir: string;

beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-store-'));
});

afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const empty = () => ({ type: 'div', props: { style: {} }, key: null });

/**
 * A test widget at version 2. Version 1 had `config.label` and the slot `q`; version 2 has
 * `config.title` and the slot `quote`.
 */
const labelWidgetV2 = defineWidget({
  id: 'label',
  version: 2,
  name: { es: 'Etiqueta', en: 'Label' },
  data: {},
  config: z.object({ title: z.string() }),
  size: { min: { w: 10, h: 10 }, default: { w: 100, h: 50 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 60_000 },
  migrations: {
    2: ({ config, bindings }) => {
      const { label, ...restConfig } = config as { label: string };
      const { q, ...restBindings } = bindings as Record<string, unknown>;
      return { config: { ...restConfig, title: label }, bindings: { ...restBindings, quote: q } };
    },
  },
  render: empty,
}) as unknown as AnyWidget;

const registryOf = (...widgets: AnyWidget[]): WidgetRegistry => {
  const byId = new Map(widgets.map((widget) => [widget.id, widget]));
  return { get: (id) => byId.get(id), list: () => widgets };
};

const widgets = registryOf(labelWidgetV2);

const binding = { providerId: 'mock:market.quote' as ProviderId, query: { symbol: 'BTC' } };

const dashboard = (id: string, overrides: Partial<Dashboard> = {}): Dashboard => ({
  schemaVersion: 1,
  id: id as DashboardId,
  name: `Dashboard ${id}`,
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [],
  updatedAt: '2026-12-05T10:00:00.000Z',
  ...overrides,
});

/** A dashboard as version 1 of the `label` widget saved it. */
const dashboardWithLabelV1 = () => ({
  ...dashboard('home'),
  widgets: [
    {
      instanceId: 'w1',
      widgetType: 'label',
      widgetVersion: 1,
      layout: { x: 0, y: 0, w: 100, h: 50, zIndex: 0 },
      config: { label: 'Hello' },
      bindings: { q: binding },
    },
  ],
});

const snapshot = (overrides: Partial<Snapshot> = {}): Snapshot => ({
  key: 'price:BTC' as SnapshotKey,
  providerId: 'mock:market.quote' as ProviderId,
  capabilityId: 'market.quote' as CapabilityId,
  value: { data: { price: 1 }, dataHash: 'hash-1', observedAt: '2026-12-05T10:00:00.000Z', fetchedAt: '2026-12-05T10:00:00.000Z' },
  lastAttemptAt: '2026-12-05T10:00:00.000Z',
  lastError: null,
  seq: 1,
  ...overrides,
});

const pathOf = (name: string) => join(dataDir, name);
const readJson = async (name: string): Promise<unknown> => JSON.parse(await nodeFs.readFile(pathOf(name), 'utf8')) as unknown;
const writeJson = (name: string, value: unknown) => nodeFs.writeFile(pathOf(name), `${JSON.stringify(value, null, 2)}\n`);
const exists = (name: string) =>
  nodeFs.stat(pathOf(name)).then(
    () => true,
    () => false,
  );

/** The bytes of each file in `dataDir` (recursive), to show that a failed start-up changed nothing. */
const contents = async (): Promise<Record<string, string>> => {
  const entries = await nodeFs.readdir(dataDir, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  return Object.fromEntries(await Promise.all(files.sort().map(async (file) => [file, await nodeFs.readFile(file, 'utf8')] as const)));
};

/** `node:fs/promises` with a `rename` that fails when the target is the named file of `dataDir` (not of the backup). */
const fsWithFailingRename = (targetName: string, error = new Error('EIO: rename failed')): StoreFs => ({
  open: (path, flags) => nodeFs.open(path, flags),
  rename: async (from, to) => {
    if (to === pathOf(targetName)) throw error;
    await nodeFs.rename(from, to);
  },
  rm: (path, options) => nodeFs.rm(path, options),
  mkdir: (path, options) => nodeFs.mkdir(path, options),
  readFile: (path, encoding) => nodeFs.readFile(path, encoding),
});

const rejectionOf = async (promise: Promise<unknown>): Promise<StoreError> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(StoreError);
    return error as StoreError;
  }
  throw new Error('The promise resolved');
};

describe('JSON store: data stays after a restart', () => {
  it('a new store on the same dataDir reads the dashboards, settings, last refresh and snapshots', async () => {
    const { store } = await openJsonStore({ dataDir, widgets });
    await store.dashboards.put(dashboard('a'));
    await store.dashboards.put(dashboard('b'));
    await store.dashboards.put(dashboard('a', { name: 'Renamed' }));
    await store.deviceSettings.set({ activeDashboardId: 'a' as DashboardId, dashboardOrder: ['a', 'b'] as DashboardId[], locale: 'es-AR', timeZone: 'UTC' });
    await store.lastRefresh.set({ bootId: 'boot-1', endMono: 123_456 });
    await store.snapshots.save(snapshot());

    const { store: reopened, migrated } = await openJsonStore({ dataDir, widgets });
    expect(migrated).toBe(false);
    expect(reopened.dashboards.list().map((d) => [d.id, d.name])).toEqual([
      ['a', 'Renamed'],
      ['b', 'Dashboard b'],
    ]);
    expect(reopened.deviceSettings.get()).toEqual({ activeDashboardId: 'a', dashboardOrder: ['a', 'b'], locale: 'es-AR', timeZone: 'UTC' });
    expect(reopened.lastRefresh.get()).toEqual({ bootId: 'boot-1', endMono: 123_456 });
    expect(reopened.snapshots.get('price:BTC' as SnapshotKey)).toEqual({ ...snapshot(), seq: 0 });
  });

  it('a deleted dashboard stays deleted after a restart; deleting an unknown id resolves false', async () => {
    const { store } = await openJsonStore({ dataDir, widgets });
    await store.dashboards.put(dashboard('a'));
    await store.dashboards.put(dashboard('b'));
    expect(await store.dashboards.delete('a' as DashboardId)).toBe(true);
    expect(await store.dashboards.delete('nope' as DashboardId)).toBe(false);
    const { store: reopened } = await openJsonStore({ dataDir, widgets });
    expect(reopened.dashboards.list().map((d) => d.id)).toEqual(['b']);
    expect(reopened.dashboards.get('a' as DashboardId)).toBeUndefined();
  });

  it('an empty dataDir gives an empty store, writes meta.json with format 1 and makes no backup', async () => {
    const { store, migrated } = await openJsonStore({ dataDir: join(dataDir, 'new'), widgets });
    expect(migrated).toBe(false);
    expect(store.dashboards.list()).toEqual([]);
    expect(store.deviceSettings.get()).toBeNull();
    expect(store.lastRefresh.get()).toBeNull();
    expect(store.snapshots.list()).toEqual([]);
    expect(await readJson('new/meta.json')).toEqual({ formatVersion: 1 });
    expect(await exists(`new/${BACKUP_FOLDER}`)).toBe(false);
  });

  it('a snapshot with a long key (a long query) is read again after a restart', async () => {
    const key = `["github","repos",null,${JSON.stringify({ repos: Array.from({ length: 40 }, (_, i) => `owner/repository-${i}`) })}]` as SnapshotKey;
    const { store } = await openJsonStore({ dataDir, widgets });
    await store.snapshots.save(snapshot({ key }));
    const { store: reopened } = await openJsonStore({ dataDir, widgets });
    expect(reopened.snapshots.get(key)?.value?.dataHash).toBe('hash-1');
  });

  it('a caller that changes a saved or a returned object later does not change the store', async () => {
    const { store } = await openJsonStore({ dataDir, widgets });
    const settings = { activeDashboardId: null, dashboardOrder: ['a'] as DashboardId[], locale: 'es-AR', timeZone: 'UTC' };
    await store.deviceSettings.set(settings);
    settings.dashboardOrder.push('b' as DashboardId);
    store.deviceSettings.get()?.dashboardOrder.push('c' as DashboardId);
    const saved = dashboard('a');
    await store.dashboards.put(saved);
    saved.name = 'Changed';
    (store.dashboards.list()[0] as Dashboard).name = 'Changed too';

    expect(store.deviceSettings.get()?.dashboardOrder).toEqual(['a']);
    expect(store.dashboards.get('a' as DashboardId)?.name).toBe('Dashboard a');
  });

  it('two puts at the same time both stay', async () => {
    const { store } = await openJsonStore({ dataDir, widgets });
    await Promise.all([store.dashboards.put(dashboard('a')), store.dashboards.put(dashboard('b'))]);
    const { store: reopened } = await openJsonStore({ dataDir, widgets });
    expect(reopened.dashboards.list().map((d) => d.id)).toEqual(['a', 'b']);
  });
});

describe('JSON store: a crash during a write', () => {
  it('a rename that fails leaves the previous file and the memory unchanged, and no temporary file', async () => {
    await openJsonStore({ dataDir, widgets }).then(({ store }) => store.dashboards.put(dashboard('a')));
    const before = await contents();

    const failure = new Error('EIO: rename failed');
    const { store } = await openJsonStore({ dataDir, widgets, fs: fsWithFailingRename('dashboards.json', failure) });
    await expect(store.dashboards.put(dashboard('a', { name: 'Lost' }))).rejects.toBe(failure);
    await expect(store.dashboards.put(dashboard('b'))).rejects.toBe(failure);

    expect(store.dashboards.list().map((d) => [d.id, d.name])).toEqual([['a', 'Dashboard a']]);
    expect(await contents()).toEqual(before);
  });

  it('a folder fsync that fails after the rename rejects, but the memory shows what the file has', async () => {
    let failFolderSync = false;
    const fs: StoreFs = {
      ...fsWithFailingRename('none'),
      open: async (path, flags) => {
        const handle = await nodeFs.open(path, flags);
        return {
          writeFile: (data) => handle.writeFile(data),
          sync: async () => {
            if (failFolderSync && path === dataDir) throw Object.assign(new Error('EIO: fsync failed'), { code: 'EIO' });
            await handle.sync();
          },
          close: () => handle.close(),
        };
      },
    };
    const { store } = await openJsonStore({ dataDir, widgets, fs });
    await store.dashboards.put(dashboard('a'));
    failFolderSync = true;
    await expect(store.dashboards.put(dashboard('b'))).rejects.toThrow('fsync failed');
    await expect(store.lastRefresh.set({ bootId: 'b', endMono: 1 })).rejects.toThrow('fsync failed');
    expect(store.dashboards.list().map((d) => d.id)).toEqual(['a', 'b']);
    expect(store.lastRefresh.get()).toEqual({ bootId: 'b', endMono: 1 });

    failFolderSync = false;
    await store.dashboards.put(dashboard('c'));
    const { store: reopened } = await openJsonStore({ dataDir, widgets });
    expect(reopened.dashboards.list().map((d) => d.id)).toEqual(['a', 'b', 'c']);
    expect(reopened.lastRefresh.get()).toEqual({ bootId: 'b', endMono: 1 });
  });

  it('after a failed write, the next write to the same file works', async () => {
    let fail = false;
    const fs: StoreFs = {
      ...fsWithFailingRename('none'),
      rename: async (from, to) => {
        if (fail) throw new Error('EIO: rename failed');
        await nodeFs.rename(from, to);
      },
    };
    const { store } = await openJsonStore({ dataDir, widgets, fs });
    fail = true;
    await expect(store.lastRefresh.set({ bootId: 'b', endMono: 1 })).rejects.toThrow('rename failed');
    expect(store.lastRefresh.get()).toBeNull();
    fail = false;
    await store.lastRefresh.set({ bootId: 'b', endMono: 2 });
    expect(store.lastRefresh.get()).toEqual({ bootId: 'b', endMono: 2 });
    expect(await readJson('last-refresh.json')).toEqual({ bootId: 'b', endMono: 2 });
  });
});

describe('JSON store: start-up stops on data that the code cannot use', () => {
  it('a format version newer than the code stops start-up with a message that names the file and the version', async () => {
    await writeJson('meta.json', { formatVersion: 2 });
    await writeJson('dashboards.json', { dashboards: [{ schemaVersion: 7, shape: 'of the future' }] });
    const before = await contents();
    const error = await rejectionOf(openJsonStore({ dataDir, widgets }));
    expect(error.file).toBe(pathOf('meta.json'));
    expect(error.message).toContain(pathOf('meta.json'));
    expect(error.message).toContain('format version 2');
    expect(error.message).toContain('supports up to 1');
    expect(await contents()).toEqual(before);
  });

  it('data files without meta.json stop start-up (no silent new store)', async () => {
    await writeJson('dashboards.json', { dashboards: [dashboard('a')] });
    const error = await rejectionOf(openJsonStore({ dataDir, widgets }));
    expect(error.file).toBe(pathOf('meta.json'));
    expect(error.message).toContain('dashboards.json');
    expect(await exists('meta.json')).toBe(false);
  });

  it('a file that is not valid JSON stops start-up, names the file and is not changed', async () => {
    await openJsonStore({ dataDir, widgets }).then(({ store }) => store.dashboards.put(dashboard('a')));
    await nodeFs.writeFile(pathOf('dashboards.json'), '{"dashboards": [');
    const before = await contents();
    const error = await rejectionOf(openJsonStore({ dataDir, widgets }));
    expect(error.file).toBe(pathOf('dashboards.json'));
    expect(error.message).toContain('not valid JSON');
    expect(await contents()).toEqual(before);
  });

  it.each([
    ['device-settings.json', { activeDashboardId: null, dashboardOrder: [], timeZone: 'UTC' }, 'locale'],
    ['device-settings.json', { activeDashboardId: null, dashboardOrder: [], locale: 'es-AR', timeZone: 'Mars/Base' }, 'timeZone'],
    ['device-settings.json', { activeDashboardId: null, dashboardOrder: [], locale: 'not a tag', timeZone: 'UTC' }, 'locale'],
    ['device-settings.json', { activeDashboardId: 'x'.repeat(65), dashboardOrder: [], locale: 'es-AR', timeZone: 'UTC' }, 'activeDashboardId'],
    ['last-refresh.json', { bootId: 'b', endMono: -1 }, 'endMono'],
    ['snapshots.json', { snapshots: [{ ...snapshot(), lastError: { code: 'nope', message: 'x' } }] }, 'snapshots.0.lastError.code'],
    ['meta.json', { formatVersion: 'one' }, 'formatVersion'],
  ])('an invalid %s stops start-up and names the file and the field', async (name, value, field) => {
    await openJsonStore({ dataDir, widgets });
    await writeJson(name, value);
    const before = await contents();
    const error = await rejectionOf(openJsonStore({ dataDir, widgets }));
    expect(error.file).toBe(pathOf(name));
    expect(error.message).toContain(field);
    expect(await contents()).toEqual(before);
  });

  it('an invalid dashboard stops start-up and names the file, the dashboard and the field', async () => {
    await openJsonStore({ dataDir, widgets });
    await writeJson('dashboards.json', { dashboards: [dashboard('a'), { ...dashboard('b'), name: '' }] });
    const error = await rejectionOf(openJsonStore({ dataDir, widgets }));
    expect(error.file).toBe(pathOf('dashboards.json'));
    expect(error.message).toContain('dashboard "b"');
    expect(error.message).toContain('name');
  });

  it('a dashboard with a schemaVersion newer than the code stops start-up with the version', async () => {
    await openJsonStore({ dataDir, widgets });
    await writeJson('dashboards.json', { dashboards: [{ ...dashboard('a'), schemaVersion: 2 }] });
    const error = await rejectionOf(openJsonStore({ dataDir, widgets }));
    expect(error.message).toContain('dashboard "a"');
    expect(error.message).toContain('schemaVersion 2');
  });
});

describe('JSON store: migrations at start-up', () => {
  it('an instance saved at version 1 is read migrated to version 2 and is written at version 2, after a backup', async () => {
    await writeJson('meta.json', { formatVersion: 1 });
    await writeJson('dashboards.json', { dashboards: [dashboardWithLabelV1()] });
    const original = await nodeFs.readFile(pathOf('dashboards.json'), 'utf8');

    const { store, migrated } = await openJsonStore({ dataDir, widgets });
    expect(migrated).toBe(true);
    const instance = store.dashboards.get('home' as DashboardId)?.widgets[0];
    expect(instance).toMatchObject({ widgetVersion: 2, config: { title: 'Hello' }, bindings: { quote: binding } });
    expect(instance?.config).not.toHaveProperty('label');

    const onDisk = (await readJson('dashboards.json')) as { dashboards: Dashboard[] };
    expect(onDisk.dashboards[0]?.widgets[0]).toMatchObject({ widgetVersion: 2, config: { title: 'Hello' }, bindings: { quote: binding } });
    expect(await nodeFs.readFile(pathOf(`${BACKUP_FOLDER}/dashboards.json`), 'utf8')).toBe(original);
    expect(await exists(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`)).toBe(false);

    // The next start-up has nothing to migrate.
    const again = await openJsonStore({ dataDir, widgets });
    expect(again.migrated).toBe(false);
    expect(again.store.dashboards.get('home' as DashboardId)?.widgets[0]?.widgetVersion).toBe(2);
  });

  it('an instance of an unknown widget or of a newer widget version stays unchanged, with no write and no backup', async () => {
    const v1 = dashboardWithLabelV1().widgets[0]!;
    const saved = {
      ...dashboard('a'),
      widgets: [
        { ...v1, instanceId: 'unknown', widgetType: 'removed' },
        { ...v1, instanceId: 'future', widgetVersion: 3 },
      ],
    };
    await writeJson('meta.json', { formatVersion: 1 });
    await writeJson('dashboards.json', { dashboards: [saved] });
    const before = await contents();
    const { store, migrated } = await openJsonStore({ dataDir, widgets });
    expect(migrated).toBe(false);
    expect(store.dashboards.get('a' as DashboardId)).toEqual(saved);
    expect(await contents()).toEqual(before);
  });

  it('an instance with no migration step for its version stops start-up and changes nothing', async () => {
    const withoutMigrations: AnyWidget = { ...labelWidgetV2, migrations: {} };
    await writeJson('meta.json', { formatVersion: 1 });
    await writeJson('dashboards.json', { dashboards: [dashboardWithLabelV1()] });
    const before = await contents();
    const error = await rejectionOf(openJsonStore({ dataDir, widgets: registryOf(withoutMigrations) }));
    expect(error.message).toContain('widget instance "w1" (label)');
    expect(error.message).toContain('version 2');
    expect(await contents()).toEqual(before);
  });

  it('a migration that fails to write leaves the data as the backup, and the next start-up migrates again', async () => {
    await writeJson('meta.json', { formatVersion: 1 });
    await writeJson('dashboards.json', { dashboards: [dashboardWithLabelV1()] });
    const original = await nodeFs.readFile(pathOf('dashboards.json'), 'utf8');

    await expect(openJsonStore({ dataDir, widgets, fs: fsWithFailingRename('dashboards.json') })).rejects.toThrow('rename failed');
    expect(await nodeFs.readFile(pathOf('dashboards.json'), 'utf8')).toBe(original);

    const { store, migrated } = await openJsonStore({ dataDir, widgets });
    expect(migrated).toBe(true);
    expect(store.dashboards.get('home' as DashboardId)?.widgets[0]?.widgetVersion).toBe(2);
  });

  it('a pending marker restores the backup files and removes the live files that the backup does not have', async () => {
    await writeJson('meta.json', { formatVersion: 1 });
    await writeJson('last-refresh.json', { bootId: 'new', endMono: 2 });
    await nodeFs.mkdir(pathOf(BACKUP_FOLDER));
    await writeJson(`${BACKUP_FOLDER}/meta.json`, { formatVersion: 1 });
    await writeJson(`${BACKUP_FOLDER}/device-settings.json`, { activeDashboardId: null, dashboardOrder: [], locale: 'es-AR', timeZone: 'UTC' });
    await writeJson(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`, { files: ['meta.json', 'device-settings.json'] });

    const { store } = await openJsonStore({ dataDir, widgets });
    expect(store.deviceSettings.get()?.locale).toBe('es-AR');
    expect(store.lastRefresh.get()).toBeNull();
    expect(await exists('last-refresh.json')).toBe(false);
    expect(await exists(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`)).toBe(false);
  });

  it('a pending marker: the removals in dataDir are made durable before the marker is removed', async () => {
    await writeJson('meta.json', { formatVersion: 1 });
    await writeJson('last-refresh.json', { bootId: 'new', endMono: 2 });
    await nodeFs.mkdir(pathOf(BACKUP_FOLDER));
    await writeJson(`${BACKUP_FOLDER}/meta.json`, { formatVersion: 1 });
    await writeJson(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`, { files: ['meta.json'] });
    const steps: string[] = [];
    const base = fsWithFailingRename('none');
    const fs: StoreFs = {
      ...base,
      open: async (path, flags) => {
        const handle = await nodeFs.open(path, flags);
        return {
          writeFile: (data) => handle.writeFile(data),
          sync: async () => {
            if (path === dataDir) steps.push('fsync dataDir');
            await handle.sync();
          },
          close: () => handle.close(),
        };
      },
      rm: async (path, options) => {
        if (path === pathOf('last-refresh.json')) steps.push('rm last-refresh.json');
        if (path === pathOf(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`)) steps.push('rm marker');
        await nodeFs.rm(path, options);
      },
    };

    await openJsonStore({ dataDir, widgets, fs });
    const removal = steps.indexOf('rm last-refresh.json');
    const marker = steps.indexOf('rm marker');
    expect(removal).toBeGreaterThanOrEqual(0);
    expect(steps.slice(removal, marker)).toContain('fsync dataDir');
  });

  it('a pending marker that is the JSON null stops start-up with a StoreError that names the marker', async () => {
    await writeJson('meta.json', { formatVersion: 1 });
    await nodeFs.mkdir(pathOf(BACKUP_FOLDER));
    await writeJson(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`, null);
    const error = await rejectionOf(openJsonStore({ dataDir, widgets }));
    expect(error.file).toBe(pathOf(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`));
  });

  it('a pending marker without meta.json stops start-up and changes nothing', async () => {
    await writeJson('meta.json', { formatVersion: 1 });
    await writeJson('last-refresh.json', { bootId: 'b', endMono: 2 });
    await nodeFs.mkdir(pathOf(BACKUP_FOLDER));
    await writeJson(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`, { files: [] });
    const before = await contents();
    const error = await rejectionOf(openJsonStore({ dataDir, widgets }));
    expect(error.file).toBe(pathOf(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`));
    expect(await contents()).toEqual(before);
  });

  describe('store format migrations', () => {
    // A test format 2: the locale moves into a `region` object. Not idempotent: a second run on
    // migrated data fails, so the test shows that an interrupted migration starts again from the backup.
    const format = {
      current: 2,
      migrations: {
        2: (files) => {
          const settings = files['device-settings.json'] as { locale: string; region?: unknown };
          if (settings.region !== undefined) throw new Error('already migrated');
          const { locale, ...rest } = settings;
          return { ...files, 'device-settings.json': { ...rest, locale: `${locale}-migrated`, region: { locale } } };
        },
      } satisfies StoreFormatMigrations,
    };
    const settingsV1 = { activeDashboardId: null, dashboardOrder: [], locale: 'es-AR', timeZone: 'UTC' };

    it('migrates the files in order and writes the new format version in meta.json', async () => {
      await writeJson('meta.json', { formatVersion: 1 });
      await writeJson('device-settings.json', settingsV1);
      const { store, migrated } = await openJsonStore({ dataDir, widgets, format });
      expect(migrated).toBe(true);
      expect(store.deviceSettings.get()?.locale).toBe('es-AR-migrated');
      expect(await readJson('meta.json')).toEqual({ formatVersion: 2 });
      expect(await readJson(`${BACKUP_FOLDER}/device-settings.json`)).toEqual(settingsV1);
      expect(await readJson(`${BACKUP_FOLDER}/meta.json`)).toEqual({ formatVersion: 1 });
    });

    it('a crash before meta.json is written: the next start-up restores the backup and migrates once', async () => {
      await writeJson('meta.json', { formatVersion: 1 });
      await writeJson('device-settings.json', settingsV1);

      await expect(openJsonStore({ dataDir, widgets, format, fs: fsWithFailingRename('meta.json') })).rejects.toThrow('rename failed');
      // Half migrated: the settings are in format 2, meta.json still says 1, and the marker is there.
      expect(await readJson('device-settings.json')).toHaveProperty('region');
      expect(await readJson('meta.json')).toEqual({ formatVersion: 1 });
      expect(await exists(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`)).toBe(true);

      const { store } = await openJsonStore({ dataDir, widgets, format });
      expect(store.deviceSettings.get()?.locale).toBe('es-AR-migrated');
      expect(await readJson('meta.json')).toEqual({ formatVersion: 2 });
      expect(await exists(`${BACKUP_FOLDER}/${BACKUP_PENDING_MARKER}`)).toBe(false);
    });
  });
});

describe('JSON store: snapshots and SD card wear', () => {
  it('a save that changes only observedAt, fetchedAt, lastAttemptAt or seq stays in memory and does not write the file', async () => {
    const { store } = await openJsonStore({ dataDir, widgets });
    expect(await store.snapshots.save(snapshot())).toEqual({ written: true });
    const fileBefore = await nodeFs.readFile(pathOf('snapshots.json'), 'utf8');

    const later = snapshot({
      value: { ...snapshot().value!, observedAt: '2026-12-05T10:05:00.000Z', fetchedAt: '2026-12-05T10:05:00.000Z' },
      lastAttemptAt: '2026-12-05T10:05:00.000Z',
      seq: 2,
    });
    expect(await store.snapshots.save(later)).toEqual({ written: false });
    expect(store.snapshots.get(later.key)).toEqual(later);
    expect(await nodeFs.readFile(pathOf('snapshots.json'), 'utf8')).toBe(fileBefore);
  });

  it('a save with new data or a new lastError writes the file', async () => {
    const { store } = await openJsonStore({ dataDir, widgets });
    await store.snapshots.save(snapshot());
    const newData = snapshot({ value: { ...snapshot().value!, data: { price: 2 }, dataHash: 'hash-2' }, seq: 2 });
    expect(await store.snapshots.save(newData)).toEqual({ written: true });
    const failed = { ...newData, lastError: { code: 'timeout' as const, message: 'Timeout' }, seq: 3 };
    expect(await store.snapshots.save(failed)).toEqual({ written: true });
    expect(await store.snapshots.save({ ...failed, lastError: { code: 'timeout', message: 'Timeout after 10 s' }, seq: 4 })).toEqual({ written: false });

    const { store: reopened } = await openJsonStore({ dataDir, widgets });
    expect(reopened.snapshots.get(failed.key)).toEqual({ ...failed, seq: 0 });
  });

  it('a value that changes and changes back during a write is still on disk after the writes', async () => {
    const { store } = await openJsonStore({ dataDir, widgets });
    const first = snapshot();
    const second = snapshot({ value: { ...first.value!, data: { price: 2 }, dataHash: 'hash-2' } });
    await Promise.all([store.snapshots.save(first), store.snapshots.save(second), store.snapshots.save(first)]);
    const { store: reopened } = await openJsonStore({ dataDir, widgets });
    expect(reopened.snapshots.get(first.key)?.value?.dataHash).toBe('hash-1');
  });

  it('the file has no seq: after a restart, seq is 0 for each key', async () => {
    const { store } = await openJsonStore({ dataDir, widgets });
    await store.snapshots.save(snapshot({ seq: 41 }));
    const onDisk = (await readJson('snapshots.json')) as { snapshots: unknown[] };
    expect(onDisk.snapshots[0]).not.toHaveProperty('seq');
    const { store: reopened } = await openJsonStore({ dataDir, widgets });
    expect(reopened.snapshots.get('price:BTC' as SnapshotKey)?.seq).toBe(0);
  });

  it('after a failed write, the snapshot stays in memory and the next save writes again', async () => {
    const failing = await openJsonStore({ dataDir, widgets, fs: fsWithFailingRename('snapshots.json') });
    await expect(failing.store.snapshots.save(snapshot())).rejects.toThrow('rename failed');
    expect(failing.store.snapshots.get('price:BTC' as SnapshotKey)).toEqual(snapshot());
    expect(await exists('snapshots.json')).toBe(false);

    const { store } = await openJsonStore({ dataDir, widgets });
    expect(await store.snapshots.save(snapshot())).toEqual({ written: true });
    expect(await exists('snapshots.json')).toBe(true);
  });
});
