import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { decode } from 'fast-png';
import type { Frame } from '@magicdashboard/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fileProfile, hatERefreshPolicy } from '../../index.js';
import { createFileAdapter, fileDevice, type FileAdapterFs } from '../index.js';

const bytes = (...values: number[]) => ({ mode: 'full' as const, bytes: Uint8Array.from(values) });

let folder: string;
let target: string;

beforeEach(async () => {
  folder = await nodeFs.mkdtemp(join(tmpdir(), 'display-file-adapter-'));
  target = join(folder, 'frames', 'frame.png');
});

afterEach(async () => {
  await nodeFs.rm(folder, { recursive: true, force: true });
});

/** `node:fs/promises` that records each step and can fail one step. */
const recordingFs = (failOn?: { step: 'rename' | 'sync' | 'folder sync'; error: Error; closeError?: Error }) => {
  const steps: string[] = [];
  const name = (path: string) => {
    if (path === target) return 'target';
    if (path === join(folder, 'frames')) return 'folder';
    return path.startsWith(join(folder, 'frames') + '/') ? 'temporary' : path;
  };
  const fs: FileAdapterFs = {
    open: async (path, flags) => {
      const handle = await nodeFs.open(path, flags);
      steps.push(`open ${name(path)}`);
      return {
        writeFile: async (data) => {
          steps.push(`write ${name(path)}`);
          await handle.writeFile(data);
        },
        sync: async () => {
          steps.push(`fsync ${name(path)}`);
          if (failOn?.step === 'sync') throw failOn.error;
          if (failOn?.step === 'folder sync' && name(path) === 'folder') throw failOn.error;
          await handle.sync();
        },
        close: async () => {
          steps.push(`close ${name(path)}`);
          await handle.close();
          if (failOn?.closeError !== undefined && name(path) === 'folder') throw failOn.closeError;
        },
      };
    },
    rename: async (from, to) => {
      steps.push(`rename ${name(from)} → ${name(to)}`);
      if (failOn?.step === 'rename') throw failOn.error;
      await nodeFs.rename(from, to);
    },
    rm: async (path, options) => {
      steps.push(`rm ${name(path)}`);
      await nodeFs.rm(path, options);
    },
    mkdir: (path, options) => nodeFs.mkdir(path, options),
  };
  return { fs, steps };
};

/** An error with a `code`, as `node:fs` gives it. */
const fsError = (code: string) => Object.assign(new Error(`${code}: operation failed`), { code });

const filesIn = async (path: string) => (await nodeFs.readdir(path)).sort();

describe('file adapter: present()', () => {
  it('writes the bytes of the request to the file (default fs: node:fs/promises)', async () => {
    const adapter = createFileAdapter({ path: target });
    await adapter.initialize();
    await adapter.present(bytes(1, 2, 3));
    expect(new Uint8Array(await nodeFs.readFile(target))).toEqual(Uint8Array.from([1, 2, 3]));
    await adapter.present(bytes(4, 5));
    expect(new Uint8Array(await nodeFs.readFile(target))).toEqual(Uint8Array.from([4, 5]));
    expect(await filesIn(join(folder, 'frames'))).toEqual(['frame.png']);
  });

  it('fsyncs the temporary file before the rename, and fsyncs the folder after the rename', async () => {
    const { fs, steps } = recordingFs();
    const adapter = createFileAdapter({ path: target, fs });
    await adapter.initialize();
    await adapter.present(bytes(1));
    const fsyncTemporary = steps.indexOf('fsync temporary');
    const rename = steps.indexOf('rename temporary → target');
    const fsyncFolder = steps.indexOf('fsync folder');
    expect(fsyncTemporary).toBeGreaterThanOrEqual(0);
    expect(rename).toBeGreaterThan(fsyncTemporary);
    expect(fsyncFolder).toBeGreaterThan(rename);
  });

  it('with a rename that fails, keeps the previous PNG unchanged, removes the temporary file and rejects', async () => {
    const adapter = createFileAdapter({ path: target });
    await adapter.initialize();
    await adapter.present(bytes(1, 2, 3));

    const failure = new Error('EIO: rename failed');
    const failing = createFileAdapter({ path: target, fs: recordingFs({ step: 'rename', error: failure }).fs });
    await expect(failing.present(bytes(9, 9, 9, 9))).rejects.toBe(failure);

    expect(new Uint8Array(await nodeFs.readFile(target))).toEqual(Uint8Array.from([1, 2, 3]));
    expect(await filesIn(join(folder, 'frames'))).toEqual(['frame.png']);
  });

  it('with an fsync of the temporary file that fails, does not rename and rejects', async () => {
    const adapter = createFileAdapter({ path: target });
    await adapter.initialize();
    await adapter.present(bytes(1, 2, 3));

    const failure = new Error('EIO: fsync failed');
    const { fs, steps } = recordingFs({ step: 'sync', error: failure });
    await expect(createFileAdapter({ path: target, fs }).present(bytes(7))).rejects.toBe(failure);

    expect(steps.some((step) => step.startsWith('rename'))).toBe(false);
    expect(new Uint8Array(await nodeFs.readFile(target))).toEqual(Uint8Array.from([1, 2, 3]));
    expect(await filesIn(join(folder, 'frames'))).toEqual(['frame.png']);
  });

  it('with an fsync of the folder that fails, rejects (the new file is in place but maybe not durable)', async () => {
    await createFileAdapter({ path: target }).initialize();
    const failure = fsError('EIO');
    const adapter = createFileAdapter({ path: target, fs: recordingFs({ step: 'folder sync', error: failure }).fs });
    await expect(adapter.present(bytes(5, 6))).rejects.toBe(failure);
    expect(new Uint8Array(await nodeFs.readFile(target))).toEqual(Uint8Array.from([5, 6]));
    expect(await filesIn(join(folder, 'frames'))).toEqual(['frame.png']);
  });
  it.each(['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'])(
    'on a file system that refuses the fsync of a folder (%s), resolves with the new file in place',
    async (code) => {
      await createFileAdapter({ path: target }).initialize();
      const adapter = createFileAdapter({ path: target, fs: recordingFs({ step: 'folder sync', error: fsError(code) }).fs });
      await expect(adapter.present(bytes(5, 6))).resolves.toBeUndefined();
      expect(new Uint8Array(await nodeFs.readFile(target))).toEqual(Uint8Array.from([5, 6]));
      expect(await filesIn(join(folder, 'frames'))).toEqual(['frame.png']);
    },
  );

  it('with an fsync of the folder and a close that both fail, rejects with the fsync error', async () => {
    await createFileAdapter({ path: target }).initialize();
    const failure = fsError('EIO');
    const fs = recordingFs({ step: 'folder sync', error: failure, closeError: fsError('EBADF') }).fs;
    await expect(createFileAdapter({ path: target, fs }).present(bytes(5))).rejects.toBe(failure);
  });
});

describe('file adapter: sleep()', () => {
  it('resolves and changes nothing, also without a previous present() or initialize()', async () => {
    const { fs, steps } = recordingFs();
    await expect(createFileAdapter({ path: target, fs }).sleep()).resolves.toBeUndefined();
    expect(steps).toEqual([]);
    expect(await filesIn(folder)).toEqual([]);
  });

  it('resolves after a present() that failed, and the previous PNG stays', async () => {
    await createFileAdapter({ path: target }).initialize();
    await createFileAdapter({ path: target }).present(bytes(1));
    const adapter = createFileAdapter({ path: target, fs: recordingFs({ step: 'rename', error: new Error('rename failed') }).fs });
    await expect(adapter.present(bytes(2))).rejects.toThrow('rename failed');
    await expect(adapter.sleep()).resolves.toBeUndefined();
    expect(new Uint8Array(await nodeFs.readFile(target))).toEqual(Uint8Array.from([1]));
  });
});

describe('fileDevice', () => {
  const frame = (): Frame => {
    const pixels = new Uint8Array(800 * 480 * 3);
    for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 11) % 256;
    return { kind: 'rgb', width: 800, height: 480, pixels };
  };

  it('without simulateHatE, uses the file profile and its policy (no cooldown)', () => {
    const { profile } = fileDevice({ path: target });
    expect(profile).toBe(fileProfile);
    expect(profile.refreshPolicy.minIntervalMs).toBe(0);
    expect(profile.refreshPolicy.maintenanceEveryMs).toBeUndefined();
  });

  it('with simulateHatE, uses the HAT E refresh policy', () => {
    const { profile } = fileDevice({ path: target, simulateHatE: true });
    expect(profile.refreshPolicy).toBe(hatERefreshPolicy);
  });

  it('with simulateHatE, keeps the theme, the palette, toPalette and encode of the file profile', () => {
    const { profile } = fileDevice({ path: target, simulateHatE: true });
    expect(profile.id).toBe('file');
    expect(profile.theme).toBe(fileProfile.theme);
    expect(profile.palette).toBeUndefined();
    expect(profile.toPalette).toBe(fileProfile.toPalette);
    expect(profile.encode).toBe(fileProfile.encode);
    expect(profile.capabilities).toEqual({ partial: false });
    // The file profile itself does not change.
    expect(fileProfile.refreshPolicy.minIntervalMs).toBe(0);
  });

  it('presents the encoded frame as a PNG file that decodes to the same pixels', async () => {
    const { profile, adapter } = fileDevice({ path: target, simulateHatE: true });
    await adapter.initialize();
    const input = frame();
    await adapter.present({ mode: 'full', bytes: profile.encode(profile.toPalette(input)) });
    const png = decode(await nodeFs.readFile(target));
    expect([png.width, png.height]).toEqual([800, 480]);
    expect(new Uint8Array(png.data)).toEqual(input.pixels);
    await expect(adapter.sleep()).resolves.toBeUndefined();
  });
});
