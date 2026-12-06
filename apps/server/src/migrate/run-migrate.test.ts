import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SPI_LOCK_FILE } from '../lock/spi-lock.js';
import { BACKUP_FOLDER, STORE_FILES } from '../store/json-store.js';
import { runMigrate, type RunMigrateOptions } from './run-migrate.js';

// Card 1.41: `update.sh` gets the result of the migration from the exit code of
// `node app/dist/migrate.js`, and the paths of the device from `--print-paths`.

let dataDir: string;
let stdout: string[];
let stderr: string[];

beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-migrate-'));
  stdout = [];
  stderr = [];
});

afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const migrate = (overrides: Partial<RunMigrateOptions> = {}) =>
  runMigrate({
    argv: [],
    env: { MAGICDASHBOARD_DATA_DIR: dataDir },
    stdout: (line) => void stdout.push(line),
    stderr: (line) => void stderr.push(line),
    ...overrides,
  });

const readJson = async (name: string): Promise<unknown> => JSON.parse(await nodeFs.readFile(join(dataDir, name), 'utf8')) as unknown;
const writeJson = (name: string, value: unknown) => nodeFs.writeFile(join(dataDir, name), `${JSON.stringify(value)}\n`);

describe('node app/dist/migrate.js', () => {
  it('an empty data folder: exit 0, the store is made, and the lock is released', async () => {
    expect(await migrate()).toBe(0);
    expect(await readJson(STORE_FILES.meta)).toEqual({ formatVersion: 1 });
    expect(await nodeFs.readdir(dataDir)).not.toContain(SPI_LOCK_FILE);
    expect(stderr).toEqual([]);
  });

  it('a store of an older format: exit 0, the store is written in the new format, after a backup', async () => {
    await writeJson(STORE_FILES.meta, { formatVersion: 1 });
    await writeJson(STORE_FILES.dashboards, { dashboards: [] });
    const exit = await migrate({ storeFormat: { current: 2, migrations: { 2: (files) => files } } });
    expect(exit).toBe(0);
    expect(await readJson(STORE_FILES.meta)).toEqual({ formatVersion: 2 });
    expect(await readJson(join(BACKUP_FOLDER, STORE_FILES.meta))).toEqual({ formatVersion: 1 });
    expect(stdout.join('\n')).toMatch(/was migrated/);
  });

  it('a migration that fails: exit 1 with a message that names the file, the store files do not change', async () => {
    await writeJson(STORE_FILES.meta, { formatVersion: 1 });
    await writeJson(STORE_FILES.dashboards, { dashboards: [] });
    const before = await nodeFs.readFile(join(dataDir, STORE_FILES.meta), 'utf8');
    const exit = await migrate({
      storeFormat: {
        current: 2,
        migrations: {
          2: () => {
            throw new Error('migration 2 broke');
          },
        },
      },
    });
    expect(exit).toBe(1);
    expect(stderr.join('\n')).toMatch(/^The migration failed: Store file .*meta\.json/);
    expect(await nodeFs.readFile(join(dataDir, STORE_FILES.meta), 'utf8')).toBe(before);
    expect(await nodeFs.readdir(dataDir)).not.toContain(SPI_LOCK_FILE);
  });

  it('a store of a newer format than the release: exit 1', async () => {
    await writeJson(STORE_FILES.meta, { formatVersion: 99 });
    expect(await migrate()).toBe(1);
    expect(stderr.join('\n')).toMatch(/format version 99/);
  });

  it('another process holds the lock (the server still runs): exit 1, the store is not opened', async () => {
    await nodeFs.writeFile(join(dataDir, SPI_LOCK_FILE), '4242\n');
    expect(await migrate({ lock: { isAlive: (pid) => pid === 4242 } })).toBe(1);
    expect(stderr.join('\n')).toMatch(/^The migration did not run: .*pid 4242/);
    expect(await nodeFs.readdir(dataDir)).not.toContain(STORE_FILES.meta);
  });

  it('an invalid config: exit 1 with the field, nothing written', async () => {
    expect(await migrate({ env: { MAGICDASHBOARD_DATA_DIR: 'relative/path' } })).toBe(1);
    expect(stderr.join('\n')).toMatch(/"dataDir"/);
    expect(await nodeFs.readdir(dataDir)).toEqual([]);
  });

  it('an unknown argument: exit 1 with the usage, nothing written', async () => {
    expect(await migrate({ argv: ['--force'] })).toBe(1);
    expect(stderr.join('\n')).toMatch(/usage/);
    expect(await nodeFs.readdir(dataDir)).toEqual([]);
  });
});

describe('node app/dist/migrate.js --print-paths', () => {
  const production = (config: Record<string, unknown>): Partial<RunMigrateOptions> => ({
    argv: ['--print-paths'],
    env: { NODE_ENV: 'production' },
    readFile: async (path) => {
      expect(path).toBe('/etc/magicdashboard/config.json');
      return JSON.stringify({ port: 8080, dataDir: '/var/lib/magicdashboard', ...config });
    },
  });

  it('prints dataDir and the health URL on 127.0.0.1 for a server on all addresses, and writes nothing', async () => {
    expect(await migrate(production({ bindHost: '0.0.0.0', allowedHosts: ['127.0.0.1', 'pi.local'] }))).toBe(0);
    expect(stdout).toEqual(['/var/lib/magicdashboard', 'http://127.0.0.1:8080/api/health']);
    expect(await nodeFs.readdir(dataDir)).toEqual([]);
  });

  it('a server on one address is probed on that address', async () => {
    expect(await migrate(production({ bindHost: '192.168.1.20', port: 9000, allowedHosts: ['192.168.1.20'] }))).toBe(0);
    expect(stdout[1]).toBe('http://192.168.1.20:9000/api/health');
  });

  it('exit 1 if allowedHosts does not contain the host of the probe (the API would answer 403)', async () => {
    expect(await migrate(production({ bindHost: '0.0.0.0', allowedHosts: ['pi.local'] }))).toBe(1);
    expect(stderr.join('\n')).toMatch(/"allowedHosts" must contain "127\.0\.0\.1"/);
    expect(stdout).toEqual([]);
  });
});
