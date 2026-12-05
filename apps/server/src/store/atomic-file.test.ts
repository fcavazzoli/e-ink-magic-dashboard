import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createWriteQueue, writeFileAtomic, type StoreFs } from './atomic-file.js';

let folder: string;
let target: string;

beforeEach(async () => {
  folder = await nodeFs.mkdtemp(join(tmpdir(), 'server-atomic-'));
  target = join(folder, 'data.json');
});

afterEach(async () => {
  await nodeFs.rm(folder, { recursive: true, force: true });
});

const fsError = (code: string) => Object.assign(new Error(`${code}: operation failed`), { code });

/** `node:fs/promises` that records each step; the `fsync` of the folder can fail. */
const recordingFs = (folderSyncError?: Error) => {
  const steps: string[] = [];
  const name = (path: string) => (path === target ? 'target' : path === folder ? 'folder' : 'temporary');
  const fs: StoreFs = {
    open: async (path, flags) => {
      const handle = await nodeFs.open(path, flags);
      return {
        writeFile: async (data) => {
          steps.push(`write ${name(path)}`);
          await handle.writeFile(data);
        },
        sync: async () => {
          steps.push(`fsync ${name(path)}`);
          if (folderSyncError !== undefined && name(path) === 'folder') throw folderSyncError;
          await handle.sync();
        },
        close: () => handle.close(),
      };
    },
    rename: async (from, to) => {
      steps.push(`rename ${name(from)} → ${name(to)}`);
      await nodeFs.rename(from, to);
    },
    rm: (path, options) => nodeFs.rm(path, options),
    mkdir: (path, options) => nodeFs.mkdir(path, options),
    readFile: (path, encoding) => nodeFs.readFile(path, encoding),
  };
  return { fs, steps };
};

describe('writeFileAtomic', () => {
  it('writes and fsyncs a temporary file, renames it over the target, then fsyncs the folder', async () => {
    const { fs, steps } = recordingFs();
    await writeFileAtomic(fs, target, 'new');
    expect(steps).toEqual(['write temporary', 'fsync temporary', 'rename temporary → target', 'fsync folder']);
    expect(await nodeFs.readFile(target, 'utf8')).toBe('new');
    expect(await nodeFs.readdir(folder)).toEqual(['data.json']);
  });

  it('rejects when the fsync of the folder fails with an I/O error (the file is in place, maybe not durable)', async () => {
    const failure = fsError('EIO');
    await expect(writeFileAtomic(recordingFs(failure).fs, target, 'new')).rejects.toBe(failure);
    expect(await nodeFs.readFile(target, 'utf8')).toBe('new');
  });

  it.each(['EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'EISDIR', 'EPERM'])('resolves on a file system that refuses the fsync of a folder (%s)', async (code) => {
    await expect(writeFileAtomic(recordingFs(fsError(code)).fs, target, 'new')).resolves.toBeUndefined();
    expect(await nodeFs.readFile(target, 'utf8')).toBe('new');
  });
});

describe('createWriteQueue', () => {
  it('runs the tasks one at a time in order, and a failed task does not stop the next one', async () => {
    const enqueue = createWriteQueue();
    const events: string[] = [];
    let release: () => void = () => undefined;
    const first = enqueue(
      () =>
        new Promise<void>((resolve) => {
          events.push('first start');
          release = () => {
            events.push('first end');
            resolve();
          };
        }),
    );
    const second = enqueue(async () => {
      events.push('second');
      throw new Error('second failed');
    });
    const third = enqueue(async () => {
      events.push('third');
      return 3;
    });
    await Promise.resolve();
    expect(events).toEqual(['first start']);
    release();
    await first;
    await expect(second).rejects.toThrow('second failed');
    await expect(third).resolves.toBe(3);
    expect(events).toEqual(['first start', 'first end', 'second', 'third']);
  });
});
