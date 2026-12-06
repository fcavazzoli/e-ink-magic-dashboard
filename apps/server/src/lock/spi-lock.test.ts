import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SPI_LOCK_FILE, SpiLockError, acquireSpiLock, type SpiLockFs } from './spi-lock.js';

let dir: string;
beforeEach(async () => {
  dir = await nodeFs.mkdtemp(join(tmpdir(), 'spi-lock-'));
});
afterEach(async () => {
  await nodeFs.rm(dir, { recursive: true, force: true });
});

const pidfile = () => join(dir, SPI_LOCK_FILE);
const alive = (pids: number[]) => (pid: number) => pids.includes(pid);

describe('acquireSpiLock', () => {
  it('writes the pid, and a second process does not get the lock while the first is alive', async () => {
    const first = await acquireSpiLock({ dir, pid: 100, isAlive: alive([100]) });
    expect(await nodeFs.readFile(pidfile(), 'utf8')).toBe('100\n');

    const second = acquireSpiLock({ dir, pid: 200, isAlive: alive([100, 200]) });
    await expect(second).rejects.toBeInstanceOf(SpiLockError);
    await expect(second).rejects.toThrow(/pid 100.*Stop that process first/);
    expect(await nodeFs.readFile(pidfile(), 'utf8')).toBe('100\n');

    await first.release();
    await acquireSpiLock({ dir, pid: 200, isAlive: alive([200]) });
    expect(await nodeFs.readFile(pidfile(), 'utf8')).toBe('200\n');
  });

  it('replaces the pidfile of a dead process', async () => {
    await nodeFs.writeFile(pidfile(), '100\n');
    await acquireSpiLock({ dir, pid: 200, isAlive: alive([200]) });
    expect(await nodeFs.readFile(pidfile(), 'utf8')).toBe('200\n');
  });

  it('replaces a pidfile without a valid pid (a crash between the create and the write)', async () => {
    await nodeFs.writeFile(pidfile(), '');
    await acquireSpiLock({ dir, pid: 200, isAlive: () => true });
    expect(await nodeFs.readFile(pidfile(), 'utf8')).toBe('200\n');
  });

  it('replaces a pidfile that has the pid of this process (a dead process of an earlier start had the same pid)', async () => {
    await nodeFs.writeFile(pidfile(), '200\n');
    await acquireSpiLock({ dir, pid: 200, isAlive: () => true });
    expect(await nodeFs.readFile(pidfile(), 'utf8')).toBe('200\n');
  });

  it('two processes that both find the same stale pidfile: only one gets the lock, and its pidfile stays', async () => {
    await nodeFs.writeFile(pidfile(), '42\n');
    // Process B reads the stale pid 42. Before B moves the file away, process A replaces it and takes the lock.
    let raced = false;
    const racingFs: SpiLockFs = {
      ...(nodeFs as unknown as SpiLockFs),
      async rename(oldPath, newPath) {
        if (!raced) {
          raced = true;
          await acquireSpiLock({ dir, pid: 100, isAlive: alive([100]) });
        }
        await nodeFs.rename(oldPath, newPath);
      },
    };
    const b = acquireSpiLock({ dir, pid: 200, isAlive: alive([100, 200]), fs: racingFs });
    await expect(b).rejects.toThrow(/pid 100/);
    expect(raced).toBe(true);
    expect(await nodeFs.readFile(pidfile(), 'utf8')).toBe('100\n');
    // No temporary or moved file stays in the folder.
    expect(await nodeFs.readdir(dir)).toEqual([SPI_LOCK_FILE]);
  });

  it('makes the folder of the pidfile', async () => {
    const nested = join(dir, 'run', 'magicdashboard');
    const lock = await acquireSpiLock({ dir: nested, pid: 300, isAlive: () => true });
    expect(lock.path).toBe(join(nested, SPI_LOCK_FILE));
    expect(await nodeFs.readFile(lock.path, 'utf8')).toBe('300\n');
  });

  it('release does not remove a pidfile of a different process', async () => {
    const lock = await acquireSpiLock({ dir, pid: 100, isAlive: () => true });
    await nodeFs.writeFile(pidfile(), '999\n');
    await lock.release();
    expect(await nodeFs.readFile(pidfile(), 'utf8')).toBe('999\n');
  });

  it('with the real liveness check, the pidfile of this process blocks a different pid', async () => {
    await nodeFs.writeFile(pidfile(), `${process.pid}\n`);
    await expect(acquireSpiLock({ dir, pid: process.pid + 1 })).rejects.toThrow(`pid ${process.pid}`);
  });
});
