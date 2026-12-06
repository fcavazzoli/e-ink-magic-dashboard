import * as nodeFs from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** An open file: the part of a `FileHandle` of `node:fs/promises` that the store uses. */
export type StoreFile = {
  writeFile(data: string | Uint8Array): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
};

/**
 * The file system port of the JSON store. `node:fs/promises` satisfies it; the tests inject a
 * different one (for example, a `rename` that fails) [PROPOSED, ADR-0018].
 */
export type StoreFs = {
  open(path: string, flags: 'w' | 'r'): Promise<StoreFile>;
  rename(oldPath: string, newPath: string): Promise<void>;
  rm(path: string, options: { force: true }): Promise<void>;
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
};

export const nodeStoreFs: StoreFs = nodeFs;

/**
 * The error codes with which some file systems (some FUSE, SMB/CIFS and 9p mounts, Docker
 * Desktop bind mounts) refuse the `fsync` of a folder. The same set as the file adapter of
 * card 1.13b (ADR-0018). The rename is done, but it is possibly not durable.
 */
const folderSyncNotSupported = new Set(['EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'EISDIR', 'EPERM']);

const errorCode = (error: unknown): string | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;

/** `fsync` of a folder, so that a rename or a removal in it is durable. */
export const syncFolder = async (fs: Pick<StoreFs, 'open'>, folder: string): Promise<void> => {
  const handle = await fs.open(folder, 'r');
  try {
    await handle.sync();
  } catch (error) {
    // Best effort: a failure of `close()` must not hide the error of the `fsync`.
    await handle.close().catch(() => undefined);
    const code = errorCode(error);
    if (code !== undefined && folderSyncNotSupported.has(code)) return;
    throw error;
  }
  await handle.close();
};

/**
 * Replaces the file at `path` with `text` (or bytes, for the image cache of card 1.20) atomically: temporary file `.<name>.tmp` in the same
 * folder → write → `fsync` → `rename` → `fsync` of the folder (the steps of the file adapter of
 * card 1.13b). If a step before the rename fails, the previous file stays unchanged, the
 * temporary file is removed and the function rejects with the first error. If only the `fsync` of
 * the folder fails, the new file is already in place: `onReplaced` runs after the rename (before
 * that `fsync`), so a caller can keep its memory equal to the file also when the function rejects.
 * The caller makes sure that only one write to the same path runs at a time (one fixed temporary name).
 */
export const writeFileAtomic = async (
  fs: Pick<StoreFs, 'open' | 'rename' | 'rm'>,
  path: string,
  text: string | Uint8Array,
  onReplaced?: () => void,
): Promise<void> => {
  const folder = dirname(path);
  const temporary = join(folder, `.${basename(path)}.tmp`);
  try {
    const file = await fs.open(temporary, 'w');
    try {
      await file.writeFile(text);
      await file.sync();
    } catch (error) {
      await file.close().catch(() => undefined);
      throw error;
    }
    await file.close();
    await fs.rename(temporary, path);
  } catch (error) {
    // Best effort: a failure here must not hide the error of the write or the rename.
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  onReplaced?.();
  await syncFolder(fs, folder);
};

/** The text of the file, or `undefined` if the file does not exist. Other errors propagate. */
export const readTextIfExists = async (fs: StoreFs, path: string): Promise<string | undefined> => {
  try {
    return await fs.readFile(path, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
};

/**
 * Serializes the writes to one file: each write starts after the previous one ends. A write
 * that fails does not stop the next one.
 */
export const createWriteQueue = () => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
};
