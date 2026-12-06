import { createHash } from 'node:crypto';
import * as nodeFs from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { SyncRasterize } from '@magicdashboard/renderer';
import type { HttpClient } from '@magicdashboard/sdk/provider';
import type { CapabilityId, Clock, ImageRef, ProviderId, WidgetInstance } from '@magicdashboard/types';
import type { Logger } from '../logger/logger.js';
import { createWriteQueue, syncFolder, writeFileAtomic, type StoreFs } from '../store/atomic-file.js';
import { findImageRefs } from './image-refs.js';
import { IMAGE_MAX_SIZE, normalizeImage, type ImageRejection, type Size } from './normalize-image.js';

// The image cache of card 1.20 (architecture §6, "Get data", step 8). The `ImageRef` items of
// the data of a snapshot are downloaded with the `http` of the provider that brought them,
// made smaller and stored as PNG files by their hash. At render time, `resolve` gives a data
// URI from memory: no network and no file read during a render.

/** The total size of the stored images; over it, the least used image goes out [PROPOSED, ADR-0018]. */
export const IMAGE_CACHE_MAX_BYTES = 32 * 1024 * 1024;

/** The folder of the cache in `dataDir`: `index.json` and one `<hash>.png` for each image [PROPOSED, ADR-0018]. */
export const IMAGE_CACHE_FOLDER = 'images';
export const IMAGE_INDEX_FILE = 'index.json';
const INDEX_FORMAT_VERSION = 1;

/**
 * The most URLs that one image keeps (the most recent ones). The same image at rotating or
 * signed URLs must not make the index grow without a limit [PROPOSED, ADR-0018].
 */
export const IMAGE_MAX_URLS = 16;

/**
 * The age (monotonic time) after which an `ingest` of a cached URL downloads it again: the image
 * at a URL can change (an avatar, a radar map). Until the new download is done, and if it fails,
 * the previous image stays in use. After a restart, the age starts at the load [PROPOSED, ADR-0018].
 */
export const IMAGE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * The wait before an `ingest` requests a URL again after a `failed` outcome: 5 minutes, then
 * double the previous wait, at most `IMAGE_RETRY_MAX_MS`. After a `rejected` outcome (the same
 * bytes give the same result) the wait is `IMAGE_RETRY_MAX_MS` at once. During the wait, the
 * `ingest` gives the last outcome with no request [PROPOSED, ADR-0018].
 */
export const IMAGE_RETRY_FIRST_MS = 5 * 60 * 1000;
export const IMAGE_RETRY_MAX_MS = 24 * 60 * 60 * 1000;

/** The most URLs whose last failure the cache keeps (the oldest goes out first) [PROPOSED, ADR-0018]. */
export const IMAGE_MAX_FAILED_URLS = 256;

/** The media type of each stored image: the cache always encodes PNG. */
export const IMAGE_MEDIA_TYPE = 'image/png';

/** The file system port of the cache. `node:fs/promises` satisfies it. */
export type ImageCacheFs = Pick<StoreFs, 'open' | 'rename' | 'rm' | 'mkdir'> & {
  readFile(path: string): Promise<Uint8Array>;
  readdir(path: string): Promise<string[]>;
};

export const nodeImageCacheFs: ImageCacheFs = nodeFs;

/** What the cache needs of a provider: the `hosts` of its manifest and its `http` (card 1.17). */
export type ImageProvider = { readonly hosts: readonly string[]; readonly http: HttpClient };

export type ImageCacheOptions = {
  dataDir: string;
  /** A synchronous rasterize port of the renderer (always `resvgRasterize` in the composition root, card 1.40). */
  rasterize: SyncRasterize;
  /** The provider of a snapshot, or `undefined` if it is not installed. */
  providerOf: (id: ProviderId) => ImageProvider | undefined;
  /** The data schema of a capability, or `undefined` if it is not known. */
  dataSchemaOf: (id: CapabilityId) => z.ZodType | undefined;
  logger: Pick<Logger, 'debug' | 'warn'>;
  /** For the age of the images and the wait after a failure (AGENTS.md rule 13). */
  clock: Pick<Clock, 'monotonicNow'>;
  fs?: ImageCacheFs;
  /** Default `IMAGE_CACHE_MAX_BYTES`. */
  maxBytes?: number;
  /** Default `IMAGE_MAX_SIZE` (800×480). */
  maxSize?: Size;
};

/** The data of one snapshot: the provider that brought it, its capability and the validated data. */
export type ImageSource = { providerId: ProviderId; capabilityId: CapabilityId; data: unknown };

export type ImageOutcome =
  /** The image is in the cache (it was there, or it is new). */
  | { url: string; status: 'cached'; hash: string }
  /** Not downloaded: the host is not in the `hosts` of the provider, or the provider is not installed. */
  | { url: string; status: 'host_not_allowed' | 'no_provider' }
  /** Downloaded, but not accepted: not a PNG, JPEG or GIF, too large, or it does not decode. */
  | { url: string; status: 'rejected'; reason: ImageRejection }
  /** The request failed (network, status that is not 2xx, limit of the `http`), or the file write failed. */
  | { url: string; status: 'failed' };

export type StoredImage = { bytes: Uint8Array; mediaType: typeof IMAGE_MEDIA_TYPE; width: number; height: number };

export type ImageCache = {
  /**
   * Finds the `ImageRef` items of the data (with the data schema of its capability) and
   * downloads the ones that are not in the cache. It never rejects: each image has an outcome.
   */
  ingest(source: ImageSource): Promise<ImageOutcome[]>;
  /**
   * The `resolve` of the `Assets` of one widget instance: a data URI that is already in memory,
   * or `null`. Only for a URL on a host of one of the providers bound to the instance. Each
   * hit counts as a use (LRU).
   */
  resolverFor(instance: Pick<WidgetInstance, 'bindings'>): (ref: ImageRef) => string | null;
  /** The image with this hash (64 hex characters), for `GET /api/assets/:hash` (card 1.25). */
  read(hash: string): StoredImage | undefined;
  /** The number of images and their total size in bytes. */
  usage(): { count: number; bytes: number };
  /**
   * Waits for the file writes that are in progress, then writes the index if the order of the
   * uses changed after the last index write. A use (`resolve`, `read`) does not write the index
   * itself (SD card wear); the composition root calls `flush()` at a clean stop [PROPOSED, ADR-0018].
   */
  flush(): Promise<void>;
};

type Entry = { hash: string; png: Uint8Array; width: number; height: number; urls: Set<string>; lastUse: number };

const indexItemSchema = z.object({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  urls: z.array(z.string()),
});
type IndexItem = z.infer<typeof indexItemSchema>;

const indexSchema = z.object({
  formatVersion: z.literal(INDEX_FORMAT_VERSION),
  /** From the least used to the most used. */
  images: z.array(indexItemSchema),
});

/** The last outcome of a URL that was not cached, and when the next request can go. */
type Failure = { outcome: ImageOutcome; retryAt: number; wait: number };

const HASH = /^[0-9a-f]{64}$/;
/** The files that the cache writes: `<hash>.png`, and the temporary files of `writeFileAtomic`. */
const CACHE_FILE = /^(?:([0-9a-f]{64})\.png|\.(?:[0-9a-f]{64}\.png|index\.json)\.tmp)$/;
const fileOf = (hash: string): string => `${hash}.png`;
const codeOf = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const hostOf = (url: string): string | undefined => {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
};

const providerIdsOf = (instance: Pick<WidgetInstance, 'bindings'>): ProviderId[] =>
  Object.values(instance.bindings).flatMap((binding) =>
    binding === null ? [] : (Array.isArray(binding) ? binding : [binding]).map(({ providerId }) => providerId),
  );

/**
 * Opens the cache in `<dataDir>/images/` and loads all its images in memory (at most
 * `maxBytes`). An index that is missing or not valid gives an empty cache: the images are
 * downloaded again, no user data is lost [PROPOSED, ADR-0018]. An entry whose file is missing
 * or has a different hash is removed, and a file that is not in the index is deleted.
 */
export const openImageCache = async (options: ImageCacheOptions): Promise<ImageCache> => {
  const { rasterize, providerOf, dataSchemaOf, logger, clock } = options;
  const fs = options.fs ?? nodeImageCacheFs;
  const maxBytes = options.maxBytes ?? IMAGE_CACHE_MAX_BYTES;
  const maxSize = options.maxSize ?? IMAGE_MAX_SIZE;
  const folder = join(options.dataDir, IMAGE_CACHE_FOLDER);
  const indexPath = join(folder, IMAGE_INDEX_FILE);

  const entries = new Map<string, Entry>();
  const byUrl = new Map<string, string>();
  /** The monotonic time of the last download of each URL in `byUrl` (or of the load). */
  const fetchedAt = new Map<string, number>();
  /**
   * The index items whose file the load could not read for a reason other than ENOENT (EIO,
   * EMFILE, EACCES). They are not in memory, but the index keeps them and the prune keeps their
   * files, so the next start can load them.
   */
  const unloaded = new Map<string, IndexItem>();
  const failures = new Map<string, Failure>();
  let uses = 0;
  let totalBytes = 0;
  /** The value of `uses` when the last index write was built; -1 if no write is known to be done. */
  let writtenUses = -1;
  const queue = createWriteQueue();
  const inFlight = new Map<string, Promise<ImageOutcome>>();

  const touch = (entry: Entry) => {
    uses += 1;
    entry.lastUse = uses;
  };

  const forgetUrl = (url: string) => {
    byUrl.delete(url);
    fetchedAt.delete(url);
  };

  const removeEntry = (entry: Entry) => {
    entries.delete(entry.hash);
    totalBytes -= entry.png.length;
    for (const url of entry.urls) if (byUrl.get(url) === entry.hash) forgetUrl(url);
  };

  /** Removes the least used images (never `keep`) until the total is not more than `maxBytes`. */
  const evict = (keep?: string) => {
    const order = [...entries.values()].sort((a, b) => a.lastUse - b.lastUse);
    for (const entry of order) {
      if (totalBytes <= maxBytes) return;
      if (entry.hash === keep) continue;
      removeEntry(entry);
      logger.debug({ hash: entry.hash, bytes: entry.png.length }, 'image cache: least used image removed');
    }
  };

  // --- Load ---------------------------------------------------------------------------------
  // The cache is not user data: no error of the load stops the server. At worst the cache
  // starts empty and the images are downloaded again [PROPOSED, ADR-0018].
  try {
    await fs.mkdir(folder, { recursive: true });
  } catch (error) {
    logger.warn({ code: codeOf(error) }, 'image cache: the folder cannot be made');
  }
  let indexChanged = false;
  /** The index exists but cannot be read (EIO, EACCES): the load deletes no file. */
  let indexUnreadable = false;
  let indexText: string | undefined;
  try {
    indexText = new TextDecoder().decode(await fs.readFile(indexPath));
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') {
      indexUnreadable = true;
      logger.warn({ code: codeOf(error) }, 'image cache: the index cannot be read: the cache starts empty');
    }
  }
  if (indexText !== undefined) {
    let parsed: z.infer<typeof indexSchema> | undefined;
    try {
      const result = indexSchema.safeParse(JSON.parse(indexText));
      parsed = result.success ? result.data : undefined;
    } catch {
      parsed = undefined;
    }
    if (parsed === undefined) {
      logger.warn({ file: indexPath }, 'the image cache index is not valid: the cache starts empty');
      indexChanged = true;
    }
    for (const item of parsed?.images ?? []) {
      let png: Uint8Array;
      try {
        png = await fs.readFile(join(folder, fileOf(item.hash)));
      } catch (error) {
        if (codeOf(error) === 'ENOENT') {
          indexChanged = true;
        } else {
          // Possibly a temporary error: the file is not deleted.
          logger.warn({ hash: item.hash, code: codeOf(error) }, 'image cache: an image file cannot be read');
          unloaded.set(item.hash, item);
        }
        continue;
      }
      if (sha256(png) !== item.hash) {
        indexChanged = true;
        continue;
      }
      const entry: Entry = { hash: item.hash, png, width: item.width, height: item.height, urls: new Set(), lastUse: 0 };
      touch(entry);
      entries.set(item.hash, entry);
      totalBytes += png.length;
      const loadedAt = clock.monotonicNow();
      for (const url of item.urls) {
        entry.urls.add(url);
        byUrl.set(url, item.hash);
        fetchedAt.set(url, loadedAt);
      }
    }
  }

  // A smaller limit than before: the least used images go out.
  if (totalBytes > maxBytes) {
    evict();
    indexChanged = true;
  }
  // The order of the load is the order of the index: nothing to write.
  if (!indexChanged) writtenUses = uses;

  const indexJson = (): string => {
    const images = [
      ...unloaded.values(),
      ...[...entries.values()]
        .sort((a, b) => a.lastUse - b.lastUse)
        .map(({ hash, width, height, urls }) => ({ hash, width, height, urls: [...urls] })),
    ];
    return `${JSON.stringify({ formatVersion: INDEX_FORMAT_VERSION, images }, null, 2)}\n`;
  };

  /** `true` for a file that the cache wrote and that the index does not have (it can be deleted). */
  const isOrphan = (name: string): boolean => {
    const match = CACHE_FILE.exec(name);
    if (match === null) return false;
    const hash = match[1];
    return hash === undefined || (!entries.has(hash) && !unloaded.has(hash));
  };

  /**
   * Writes the index, then deletes the files of the cache that the index does not have. Only the
   * names that the cache writes are deleted; any other name (a folder, a file of the user) stays.
   */
  const writeIndexAndPrune = async () => {
    const generation = uses;
    await writeFileAtomic(fs, indexPath, indexJson());
    writtenUses = generation;
    let removed = false;
    for (const name of await fs.readdir(folder)) {
      if (!isOrphan(name)) continue;
      try {
        await fs.rm(join(folder, name), { force: true });
        removed = true;
      } catch (error) {
        logger.warn({ code: codeOf(error) }, 'image cache: a file that is not in the index cannot be deleted');
      }
    }
    if (removed) await syncFolder(fs, folder);
  };

  // --- Ingest -------------------------------------------------------------------------------
  const logWriteError = (error: unknown) => {
    logger.warn({ code: codeOf(error) }, 'image cache: a file write failed');
  };

  // A file that is not in the index (a write that stopped before the index, or a temporary file).
  let orphans = false;
  try {
    orphans = !indexUnreadable && (await fs.readdir(folder)).some(isOrphan);
  } catch (error) {
    logger.warn({ code: codeOf(error) }, 'image cache: the folder cannot be read');
  }
  if (indexChanged || orphans) {
    // If this write fails, the cache stays as it is in memory; the next write tries again.
    await queue(writeIndexAndPrune).catch(logWriteError);
  }

  /**
   * Adds a URL to an image; the oldest URL goes out after `IMAGE_MAX_URLS` (rotating or signed
   * URLs). If the URL was on a different image (its content changed), it leaves that image, and
   * that image goes out when it has no URL left.
   */
  const addUrl = (entry: Entry, url: string) => {
    const previous = byUrl.get(url);
    const previousEntry = previous === undefined || previous === entry.hash ? undefined : entries.get(previous);
    if (previousEntry !== undefined) {
      previousEntry.urls.delete(url);
      if (previousEntry.urls.size === 0) removeEntry(previousEntry);
    }
    entry.urls.delete(url);
    entry.urls.add(url);
    byUrl.set(url, entry.hash);
    fetchedAt.set(url, clock.monotonicNow());
    for (const old of entry.urls) {
      if (entry.urls.size <= IMAGE_MAX_URLS) break;
      entry.urls.delete(old);
      if (byUrl.get(old) === entry.hash) forgetUrl(old);
    }
  };

  const store = (url: string, image: { png: Uint8Array; width: number; height: number }): Promise<ImageOutcome> =>
    queue(async () => {
      const hash = sha256(image.png);
      const existing = entries.get(hash);
      if (existing !== undefined) {
        addUrl(existing, url);
        touch(existing);
      } else {
        try {
          await writeFileAtomic(fs, join(folder, fileOf(hash)), image.png);
        } catch (error) {
          // The previous files do not change; the image is not in the cache.
          logWriteError(error);
          return { url, status: 'failed' } as const;
        }
        const entry: Entry = { hash, ...image, urls: new Set(), lastUse: 0 };
        unloaded.delete(hash);
        entries.set(hash, entry);
        addUrl(entry, url);
        touch(entry);
        totalBytes += image.png.length;
        evict(hash);
      }
      try {
        await writeIndexAndPrune();
      } catch (error) {
        // The image file is on disk and the image is in memory: it resolves. The next index
        // write (the next add, or `flush()`) writes it; until then, a restart deletes its file.
        logWriteError(error);
      }
      return { url, status: 'cached', hash } as const;
    });

  const download = async (url: string, provider: ImageProvider, host: string): Promise<ImageOutcome> => {
    let bytes: Uint8Array;
    try {
      const response = await provider.http.request(url, { method: 'GET', signal: new AbortController().signal });
      if (response.status < 200 || response.status > 299) {
        logger.warn({ host, status: response.status }, 'image cache: the image request failed');
        return { url, status: 'failed' };
      }
      bytes = await response.bytes();
    } catch {
      // The `http` already logs the reason, without the URL query.
      return { url, status: 'failed' };
    }
    const result = normalizeImage(bytes, { rasterize, maxSize });
    if (!result.ok) {
      logger.warn({ host, reason: result.reason }, 'image cache: the image is not accepted');
      return { url, status: 'rejected', reason: result.reason };
    }
    if (result.png.length > maxBytes) return { url, status: 'rejected', reason: 'too_large' };
    return store(url, result);
  };

  const cachedEntry = (url: string): Entry | undefined => {
    const hash = byUrl.get(url);
    return hash === undefined ? undefined : entries.get(hash);
  };

  /** A use of the image of `url`, as an outcome. */
  const useCached = (url: string, entry: Entry): ImageOutcome => {
    touch(entry);
    return { url, status: 'cached', hash: entry.hash };
  };

  /** Remembers an outcome that is not `cached`, so the URL is not requested again too soon. */
  const rememberFailure = (url: string, outcome: ImageOutcome) => {
    const previous = failures.get(url);
    const wait =
      outcome.status === 'rejected' ? IMAGE_RETRY_MAX_MS : Math.min(IMAGE_RETRY_MAX_MS, previous === undefined ? IMAGE_RETRY_FIRST_MS : previous.wait * 2);
    failures.delete(url);
    failures.set(url, { outcome, retryAt: clock.monotonicNow() + wait, wait });
    for (const oldest of failures.keys()) {
      if (failures.size <= IMAGE_MAX_FAILED_URLS) break;
      failures.delete(oldest);
    }
  };

  const refresh = async (url: string, provider: ImageProvider, host: string): Promise<ImageOutcome> => {
    const outcome = await download(url, provider, host);
    if (outcome.status === 'cached') {
      failures.delete(url);
      return outcome;
    }
    rememberFailure(url, outcome);
    // A new download of a cached URL failed: the previous image stays in use.
    const entry = cachedEntry(url);
    return entry === undefined ? outcome : useCached(url, entry);
  };

  const ingestOne = (url: string, providerId: ProviderId): Promise<ImageOutcome> => {
    // The provider and its hosts are checked first, also for a URL that is in the cache.
    const provider = providerOf(providerId);
    if (provider === undefined) return Promise.resolve({ url, status: 'no_provider' });
    const host = hostOf(url);
    // Checked before any request: the image is not downloaded (the `http` would also refuse it).
    if (host === undefined || !provider.hosts.includes(host)) {
      logger.warn({ provider: providerId, host }, 'image cache: the image host is not in the hosts of the provider');
      return Promise.resolve({ url, status: 'host_not_allowed' });
    }
    const now = clock.monotonicNow();
    const entry = cachedEntry(url);
    if (entry !== undefined && now - (fetchedAt.get(url) ?? now) < IMAGE_MAX_AGE_MS) return Promise.resolve(useCached(url, entry));
    const failure = failures.get(url);
    if (failure !== undefined && now < failure.retryAt) {
      return Promise.resolve(entry === undefined ? failure.outcome : useCached(url, entry));
    }
    const pending = inFlight.get(url);
    if (pending !== undefined) return pending;
    const task = refresh(url, provider, host).finally(() => inFlight.delete(url));
    inFlight.set(url, task);
    return task;
  };

  return {
    async ingest({ providerId, capabilityId, data }) {
      const schema = dataSchemaOf(capabilityId);
      if (schema === undefined) return [];
      const refs = findImageRefs(schema, data);
      return Promise.all(refs.map(({ url }) => ingestOne(url, providerId)));
    },

    resolverFor(instance) {
      const hosts = new Set(providerIdsOf(instance).flatMap((id) => providerOf(id)?.hosts ?? []));
      return (ref) => {
        const host = hostOf(ref.url);
        if (host === undefined || !hosts.has(host)) return null;
        const hash = byUrl.get(ref.url);
        const entry = hash === undefined ? undefined : entries.get(hash);
        if (entry === undefined) return null;
        touch(entry);
        return `data:${IMAGE_MEDIA_TYPE};base64,${Buffer.from(entry.png.buffer, entry.png.byteOffset, entry.png.byteLength).toString('base64')}`;
      };
    },

    read(hash) {
      if (!HASH.test(hash)) return undefined;
      const entry = entries.get(hash);
      if (entry === undefined) return undefined;
      touch(entry);
      return { bytes: entry.png, mediaType: IMAGE_MEDIA_TYPE, width: entry.width, height: entry.height };
    },

    usage: () => ({ count: entries.size, bytes: totalBytes }),

    flush: () =>
      queue(async () => {
        if (uses !== writtenUses) await writeIndexAndPrune();
      }),
  };
};
