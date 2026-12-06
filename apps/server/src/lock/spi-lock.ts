import { randomUUID } from 'node:crypto';
import * as nodeFs from 'node:fs/promises';
import { join } from 'node:path';

/** The folder of the SPI lock on the Pi (systemd `RuntimeDirectory=magicdashboard`) [PROPOSED, ADR-0018]. */
export const PRODUCTION_LOCK_DIR = '/run/magicdashboard';

/** The name of the pidfile. */
export const SPI_LOCK_FILE = 'spi.lock';

/** What the lock needs of the file system: `node:fs/promises` satisfies it. */
export type SpiLockFs = {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  writeFile(path: string, data: string, options: { flag: 'wx'; flush: true }): Promise<void>;
  link(existingPath: string, newPath: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
  rm(path: string, options: { force: true }): Promise<void>;
};

export type AcquireSpiLockOptions = {
  /** The folder of the pidfile: `/run/magicdashboard` in production, `dataDir` in development. */
  dir: string;
  /** Default: `process.pid`. */
  pid?: number;
  /** Is a process with this pid alive? Default: `process.kill(pid, 0)` (no signal is sent). */
  isAlive?: (pid: number) => boolean;
  fs?: SpiLockFs;
};

export type SpiLock = {
  /** The path of the pidfile. */
  readonly path: string;
  /** Removes the pidfile if it still has the pid of this process. A second call does nothing. */
  release(): Promise<void>;
};

/** Another process holds the lock: the server must not start. */
export class SpiLockError extends Error {
  readonly holderPid: number;

  constructor(path: string, holderPid: number) {
    super(`Another server process (pid ${holderPid}) holds the display lock ${path}. Stop that process first; only one process can use the display.`);
    this.name = 'SpiLockError';
    this.holderPid = holderPid;
  }
}

/** `process.kill(pid, 0)`: ESRCH = no process; EPERM = a process of a different user (alive). */
export const processIsAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | undefined)?.code;

/** The pid in the text of a pidfile, or `undefined` if the text has no valid pid. */
const pidOf = (text: string): number | undefined => {
  const trimmed = text.trim();
  const value = /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
  return value !== undefined && value > 0 ? value : undefined;
};

/**
 * The SPI lock between processes (card 1.24) [PROPOSED, ADR-0018]: a pidfile, pure JS (AGENTS.md
 * rule 11: no native module). Only one server process can use the display.
 *
 * - The create is atomic with its content: the pid goes into a temporary file (`wx`, flushed),
 *   and `link(temp, spi.lock)` puts it in place; `EEXIST` means that the file exists. So a
 *   different process never reads a pidfile that is empty because its create is in progress.
 * - If the pidfile exists and its process is alive, the start-up stops with a `SpiLockError`.
 * - A pidfile of a dead process, of this pid (the process that wrote it is dead: this process
 *   has its pid), or with no valid pid is replaced. The replacement never removes by path: it
 *   renames the pidfile to a unique name and reads it again. If the text is not the text that it
 *   found stale, a different process took the lock in between: the file goes back with `link`
 *   (which does not overwrite) and the start-up stops with a `SpiLockError`.
 * - Known limit: while the file is renamed (between the rename and the `link` back), a third
 *   process that starts at the same time can create a new pidfile. This needs three starts at the
 *   same moment and a stale pidfile; the systemd unit starts one process.
 */
export async function acquireSpiLock(options: AcquireSpiLockOptions): Promise<SpiLock> {
  const fs = options.fs ?? (nodeFs as unknown as SpiLockFs);
  const pid = options.pid ?? process.pid;
  const isAlive = options.isAlive ?? processIsAlive;
  const path = join(options.dir, SPI_LOCK_FILE);
  const unique = () => `${path}.${pid}.${randomUUID()}`;
  await fs.mkdir(options.dir, { recursive: true });

  const readOrEmpty = (file: string) =>
    fs.readFile(file, 'utf8').catch((error: unknown) => {
      if (codeOf(error) === 'ENOENT') return '';
      throw error;
    });

  /** Puts a pidfile with this pid in place. `false` if a pidfile exists. */
  const create = async (): Promise<boolean> => {
    const temp = `${unique()}.tmp`;
    await fs.writeFile(temp, `${pid}\n`, { flag: 'wx', flush: true });
    try {
      await fs.link(temp, path);
      return true;
    } catch (error) {
      if (codeOf(error) === 'EEXIST') return false;
      throw error;
    } finally {
      await fs.rm(temp, { force: true });
    }
  };

  // Two tries: the second one comes after the removal of a stale pidfile.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (await create()) {
      let released = false;
      return {
        path,
        async release() {
          if (released) return;
          released = true;
          const text = await fs.readFile(path, 'utf8').catch(() => undefined);
          if (text?.trim() === String(pid)) await fs.rm(path, { force: true });
        },
      };
    }
    const text = await readOrEmpty(path);
    const holder = pidOf(text);
    if (holder !== undefined && holder !== pid && isAlive(holder)) throw new SpiLockError(path, holder);

    // Stale: move it away, then make sure that the moved file is the one that was judged stale.
    const moved = unique();
    try {
      await fs.rename(path, moved);
    } catch (error) {
      if (codeOf(error) === 'ENOENT') continue; // A different process removed it first.
      throw error;
    }
    const movedText = await readOrEmpty(moved);
    if (movedText !== text) {
      // A different process took the lock after the read: put its pidfile back.
      await fs.link(moved, path).catch((error: unknown) => {
        if (codeOf(error) !== 'EEXIST') throw error;
      });
      await fs.rm(moved, { force: true });
      throw new SpiLockError(path, pidOf(movedText) ?? 0);
    }
    await fs.rm(moved, { force: true });
  }
  // A different process made a new pidfile between the removal and the second create.
  throw new SpiLockError(path, pidOf(await readOrEmpty(path)) ?? 0);
}
