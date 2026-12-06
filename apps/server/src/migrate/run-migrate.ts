import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import { registry as defaultRegistry } from '@magicdashboard/widgets';

import { loadServerConfig, type LoadServerConfigOptions, type ServerConfig } from '../config/server-config.js';
import { PRODUCTION_LOCK_DIR, acquireSpiLock } from '../lock/spi-lock.js';
import { openJsonStore, type StoreFormatMigrations } from '../store/json-store.js';

/**
 * The migration as a separate step with an exit code (card 1.41) [PROPOSED, ADR-0018, row
 * "Migration step of update.sh"]. `infra/update/update.sh` runs `node app/dist/migrate.js` of the
 * new release, with the service stopped, before it switches the `current` symlink:
 *
 *   node app/dist/migrate.js                 takes the SPI lock (as the server does), opens the
 *                                            JSON store of `dataDir` (backup → migrate, card 1.14),
 *                                            releases the lock. Exit code 0: the store has the
 *                                            format of this release; 1: it does not (the message
 *                                            names the file).
 *   node app/dist/migrate.js --print-paths   reads only the config and prints two lines: `dataDir`
 *                                            and the URL of `GET /api/health` that update.sh polls.
 *                                            Exit code 1 if the config is not valid, or if the
 *                                            `Host` of that URL is not in `allowedHosts` (the API
 *                                            would answer 403, and each update would roll back).
 *
 * The config is the config of the server (same environment variables, same file).
 */
export type RunMigrateOptions = {
  argv: readonly string[];
  env: LoadServerConfigOptions['env'];
  readFile?: LoadServerConfigOptions['readFile'];
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  /** Default: `/run/magicdashboard` in production, `dataDir` in development (as `createServer`). */
  lockDir?: string;
  /** For the tests of the lock: the liveness check of the holder of a pidfile. */
  lock?: { pid?: number; isAlive?: (pid: number) => boolean };
  /** Default: the widget registry of the server. */
  registry?: WidgetRegistry;
  /** Default: the store format of this code. The tests inject a format and its migrations. */
  storeFormat?: { current: number; migrations: StoreFormatMigrations };
};

/** The host that a health probe on this computer uses for `bindHost`. */
const probeHostOf = (bindHost: string): string => {
  if (bindHost === '0.0.0.0' || bindHost === '::') return '127.0.0.1';
  return bindHost.includes(':') ? `[${bindHost}]` : bindHost;
};

/** The URL of `GET /api/health` on this computer. */
export const healthUrlOf = (config: Pick<ServerConfig, 'bindHost' | 'port'>): string => `http://${probeHostOf(config.bindHost)}:${String(config.port)}/api/health`;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Resolves the exit code: 0 or 1. */
export async function runMigrate(options: RunMigrateOptions): Promise<number> {
  const args = options.argv;
  if (args.length > 1 || (args.length === 1 && args[0] !== '--print-paths')) {
    options.stderr('usage: node app/dist/migrate.js [--print-paths]');
    return 1;
  }

  let config: ServerConfig;
  try {
    config = await loadServerConfig({ env: options.env, ...(options.readFile === undefined ? {} : { readFile: options.readFile }) });
  } catch (error) {
    options.stderr(messageOf(error));
    return 1;
  }

  if (args[0] === '--print-paths') {
    const probeHost = probeHostOf(config.bindHost);
    if (!config.allowedHosts.includes(probeHost)) {
      options.stderr(`Invalid server configuration: "allowedHosts" must contain "${probeHost}": update.sh checks GET /api/health on this host, and the API answers 403 for a Host that is not allowed.`);
      return 1;
    }
    options.stdout(config.dataDir);
    options.stdout(healthUrlOf(config));
    return 0;
  }

  const lockDir = options.lockDir ?? (config.environment === 'production' ? PRODUCTION_LOCK_DIR : config.dataDir);
  let lock;
  try {
    lock = await acquireSpiLock({ dir: lockDir, ...options.lock });
  } catch (error) {
    options.stderr(`The migration did not run: ${messageOf(error)}`);
    return 1;
  }
  try {
    const { migrated } = await openJsonStore({
      dataDir: config.dataDir,
      widgets: options.registry ?? defaultRegistry,
      ...(options.storeFormat === undefined ? {} : { format: options.storeFormat }),
    });
    options.stdout(migrated ? `the store in ${config.dataDir} was migrated (the files before the migration are in ${config.dataDir}/backup)` : `the store in ${config.dataDir} needs no migration`);
    return 0;
  } catch (error) {
    options.stderr(`The migration failed: ${messageOf(error)}`);
    return 1;
  } finally {
    await lock.release();
  }
}
