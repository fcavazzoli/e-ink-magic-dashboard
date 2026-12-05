import * as nodeFs from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import type { Frame, PresentRequest } from '@magicdashboard/types';

import { fileProfile } from '../../file-profile.js';
import { hatERefreshPolicy } from '../../hat-e/refresh-policy.js';
import type { DisplayAdapter, DisplayDevice, DisplayProfile } from '../../profile.js';

/** An open file: the part of a `FileHandle` of `node:fs/promises` that the adapter uses. */
export type WritableFile = {
  writeFile(data: Uint8Array): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
};

/**
 * The file system port of the file adapter. `node:fs/promises` satisfies it; the tests
 * inject a different one (for example, a `rename` that fails).
 */
export type FileAdapterFs = {
  open(path: string, flags: 'w' | 'r'): Promise<WritableFile>;
  rename(oldPath: string, newPath: string): Promise<void>;
  rm(path: string, options: { force: true }): Promise<void>;
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
};

export type FileDeviceOptions = {
  /**
   * The PNG file that each `present()` replaces. It must be a regular file that the server
   * owns, not a symlink: the `rename` puts a new file in its place, so a symlink becomes a
   * regular file, and the mode, the owner and the group of the previous file are not kept.
   */
  path: string;
  /**
   * Simulates the refresh limits of the HAT (E) panel: the device uses the HAT E refresh
   * policy (180 s) and keeps all the other parts of the file profile (ADR-0005, ADR-0012).
   */
  simulateHatE?: boolean;
  /** Default: `node:fs/promises`. */
  fs?: FileAdapterFs;
};

/**
 * The error codes with which some file systems (some FUSE, SMB/CIFS and 9p mounts, Docker
 * Desktop bind mounts) refuse the `fsync` of a folder. The adapter cannot make the rename
 * durable there, but the frame is in place: `present()` resolves. Other errors (for example
 * `EIO`) still reject [PROPOSED, ADR-0018].
 */
const folderSyncNotSupported = new Set(['EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'EISDIR', 'EPERM']);

const isFolderSyncNotSupported = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' && folderSyncNotSupported.has(error.code);

/**
 * The file adapter (ADR-0012): `present()` replaces the file at `path` with the bytes of the
 * request (the PNG of `fileProfile.encode`) atomically, so a reader never sees half a file:
 * temporary file in the same folder → `fsync` → `rename` → `fsync` of the folder. If a step
 * fails, the previous file stays unchanged, the temporary file is removed and `present()`
 * rejects. If the file system does not support the `fsync` of a folder, `present()` resolves
 * without it. `sleep()` and `dispose()` do nothing: the image stays in the file [PROPOSED,
 * ADR-0012].
 */
export const createFileAdapter = (options: { path: string; fs?: FileAdapterFs }): DisplayAdapter => {
  const fs = options.fs ?? nodeFs;
  const target = options.path;
  const folder = dirname(target);
  // Same folder as the target, so `rename` replaces it atomically. The coordinator never runs
  // two `present()` at the same time (ADR-0005), so one fixed name is sufficient; a file left
  // by a crash is overwritten [PROPOSED, ADR-0018]. This assumes one writer for each path: two
  // processes that write to the same path are not supported (the lock of card 1.24).
  const temporary = join(folder, `.${basename(target)}.tmp`);

  const writeTemporary = async (bytes: Uint8Array): Promise<void> => {
    const file = await fs.open(temporary, 'w');
    try {
      await file.writeFile(bytes);
      await file.sync();
    } catch (error) {
      await file.close().catch(() => undefined);
      throw error;
    }
    await file.close();
  };

  const syncFolder = async (): Promise<void> => {
    const handle = await fs.open(folder, 'r');
    try {
      await handle.sync();
    } catch (error) {
      // Best effort: a failure of `close()` must not hide the error of the `fsync`.
      await handle.close().catch(() => undefined);
      if (isFolderSyncNotSupported(error)) return;
      throw error;
    }
    await handle.close();
  };

  return {
    initialize: async () => {
      await fs.mkdir(folder, { recursive: true });
    },
    present: async (req: PresentRequest) => {
      try {
        await writeTemporary(req.bytes);
        await fs.rename(temporary, target);
      } catch (error) {
        // Best effort: a failure here must not hide the error of the write or the rename.
        await fs.rm(temporary, { force: true }).catch(() => undefined);
        throw error;
      }
      // After the rename, the new file is in place; the folder `fsync` makes the rename
      // durable. If it fails with an I/O error, `present()` rejects: the coordinator cannot
      // know that the frame survives a power cut. If the file system does not support the
      // `fsync` of a folder, `present()` resolves (see `isFolderSyncNotSupported`).
      await syncFolder();
    },
    sleep: async () => {},
    dispose: async () => {},
  };
};

/**
 * The file device: `fileProfile` and the file adapter. With `simulateHatE`, the profile is the
 * file profile with the HAT E refresh policy: this is the only permitted mix of parts of
 * different profiles (ADR-0005, ADR-0012). Only an explicit flag activates it.
 */
export const fileDevice = (options: FileDeviceOptions): DisplayDevice<Frame> => {
  const profile: DisplayProfile<Frame> = options.simulateHatE === true ? { ...fileProfile, refreshPolicy: hatERefreshPolicy } : fileProfile;
  const adapterOptions = options.fs === undefined ? { path: options.path } : { path: options.path, fs: options.fs };
  return { profile, adapter: createFileAdapter(adapterOptions) };
};
