import { createHash } from 'node:crypto';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode, encode } from 'fast-png';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { fileTheme } from '@magicdashboard/display';
import { loadFonts, renderTile, type RenderOptions } from '@magicdashboard/renderer';
import { resvgRasterize } from '@magicdashboard/renderer/resvg';
import type { HttpClient, HttpResponse } from '@magicdashboard/sdk/provider';
import type { CapabilityId, ProviderId, WidgetInstance, WidgetInstanceId } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { createFakeClock, type FakeClock } from '../clock/fake-clock.js';
import {
  IMAGE_CACHE_FOLDER,
  IMAGE_INDEX_FILE,
  IMAGE_MAX_AGE_MS,
  IMAGE_MAX_URLS,
  IMAGE_RETRY_FIRST_MS,
  IMAGE_RETRY_MAX_MS,
  nodeImageCacheFs,
  openImageCache,
  type ImageCacheFs,
  type ImageCacheOptions,
  type ImageProvider,
} from './image-cache.js';

// Card 1.20. No network: each provider has a fake `HttpClient` that answers from a map and
// records each requested URL. The files go to a temporary `dataDir`.

const PROVIDER = 'coingecko' as ProviderId;
const OTHER_PROVIDER = 'other' as ProviderId;
const HOST = 'assets.coingecko.com';
const QUOTE = marketQuote.id as CapabilityId;

let dataDir: string;
let clock: FakeClock;

beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-images-'));
  clock = createFakeClock();
});

afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

/** An RGBA PNG of `w × h` of one color. */
const solidPng = (w: number, h: number, rgb: readonly [number, number, number]): Uint8Array => {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4);
  return encode({ width: w, height: h, data, channels: 4, depth: 8 });
};

const response = (status: number, body: Uint8Array): HttpResponse => ({
  status,
  headers: {},
  text: async () => Buffer.from(body).toString('utf8'),
  json: async () => JSON.parse(Buffer.from(body).toString('utf8')) as unknown,
  bytes: async () => body,
});

/** A fake `HttpClient` that answers from `files` (URL → bytes); any other URL gets a 404. */
const fakeHttp = (files: Record<string, Uint8Array>) => {
  const requested: string[] = [];
  const http: HttpClient = {
    request: async (url) => {
      requested.push(url);
      const body = files[url];
      return body === undefined ? response(404, new Uint8Array()) : response(200, body);
    },
  };
  return { http, requested };
};

const silent = { debug: () => {}, warn: () => {} };

const open = (providers: Record<string, ImageProvider>, extra: Partial<ImageCacheOptions> = {}) =>
  openImageCache({
    dataDir,
    rasterize: resvgRasterize,
    providerOf: (id) => providers[id],
    dataSchemaOf: (id) => (id === QUOTE ? marketQuote.data : undefined),
    logger: silent,
    clock,
    ...extra,
  });

const quoteWithIcon = (url: string) => marketQuote.data.parse({ ...marketQuote.examples.minimal, icon: { url } });

const priceInstance = (providerId: ProviderId = PROVIDER): WidgetInstance => ({
  instanceId: 'btc' as WidgetInstanceId,
  widgetType: 'price',
  widgetVersion: 1,
  layout: { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
  config: {},
  bindings: { quote: { providerId, query: { symbol: 'BTC' } } },
});

const iconUrl = `https://${HOST}/coins/images/1/large/bitcoin.png`;

describe('download of the ImageRef items of the data', () => {
  it('downloads the icon of the data with the http of the provider and resolves it as a data URI', async () => {
    const { http, requested } = fakeHttp({ [iconUrl]: solidPng(64, 64, [255, 0, 0]) });
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });

    const outcomes = await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });

    expect(outcomes).toEqual([{ url: iconUrl, status: 'cached', hash: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    expect(requested).toEqual([iconUrl]);
    const src = cache.resolverFor(priceInstance())({ url: iconUrl });
    expect(src).toMatch(/^data:image\/png;base64,/);
    const image = decode(Buffer.from((src ?? '').split(',')[1] ?? '', 'base64'));
    expect([image.width, image.height]).toEqual([64, 64]);
    expect([...image.data.slice(0, 4)]).toEqual([255, 0, 0, 255]);
  });

  it('an image from a host outside the hosts of the provider is not downloaded, and the widget draws without it', async () => {
    const foreign = 'https://evil.example.com/logo.png';
    const { http, requested } = fakeHttp({ [foreign]: solidPng(64, 64, [255, 0, 0]) });
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });

    const outcomes = await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(foreign) });

    expect(outcomes).toEqual([{ url: foreign, status: 'host_not_allowed' }]);
    expect(requested).toEqual([]);
    expect(cache.usage()).toEqual({ count: 0, bytes: 0 });

    // The price widget draws its tile without the icon: the same pixels as with no image at all.
    const fonts = await loadFonts();
    const options = (resolve: (ref: { url: string }) => string | null): RenderOptions => ({
      registry,
      theme: fileTheme,
      fonts,
      rasterize: resvgRasterize,
      ctx: { now: new Date('2026-12-05T12:00:00Z'), locale: 'en-US', timeZone: 'UTC' },
      assetsFor: () => ({ resolve, local: () => 'data:,' }),
    });
    const slots = { quote: { status: 'ok' as const, value: quoteWithIcon(foreign), observedAt: '2026-12-05T12:00:00Z' } };
    const instance = priceInstance();
    const withCache = await renderTile(instance, slots, options(cache.resolverFor(instance)));
    const withoutImage = await renderTile(instance, slots, options(() => null));
    expect(Buffer.from(withCache.rgba).equals(Buffer.from(withoutImage.rgba))).toBe(true);
    // Control: an icon from an allowed host is drawn (the tile changes).
    const allowed = fakeHttp({ [iconUrl]: solidPng(64, 64, [255, 0, 0]) });
    const allowedCache = await open({ [PROVIDER]: { hosts: [HOST], http: allowed.http } }, { dataDir: join(dataDir, 'allowed') });
    await allowedCache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });
    const allowedSlots = { quote: { ...slots.quote, value: quoteWithIcon(iconUrl) } };
    const withIcon = await renderTile(instance, allowedSlots, options(allowedCache.resolverFor(instance)));
    const withIconMissing = await renderTile(instance, allowedSlots, options(() => null));
    expect(Buffer.from(withIcon.rgba).equals(Buffer.from(withIconMissing.rgba))).toBe(false);
  });

  it('resolve gives null for a widget whose providers do not have the host of the image', async () => {
    const { http } = fakeHttp({ [iconUrl]: solidPng(8, 8, [0, 0, 255]) });
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http }, [OTHER_PROVIDER]: { hosts: ['api.other.test'], http } });
    await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });

    expect(cache.resolverFor(priceInstance(PROVIDER))({ url: iconUrl })).not.toBeNull();
    expect(cache.resolverFor(priceInstance(OTHER_PROVIDER))({ url: iconUrl })).toBeNull();
  });

  it('a large image is stored at most at 800×480, with the same aspect ratio', async () => {
    const { http } = fakeHttp({ [iconUrl]: solidPng(2000, 1000, [0, 128, 0]) });
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });
    const [outcome] = await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });

    const stored = cache.read(outcome?.status === 'cached' ? outcome.hash : '');
    expect(stored && [stored.width, stored.height]).toEqual([800, 400]);
    const image = decode(stored?.bytes ?? new Uint8Array());
    expect([image.width, image.height]).toEqual([800, 400]);
  });

  it('a response that is not a PNG, JPEG or GIF is not stored, and a failed request stores nothing', async () => {
    const svgUrl = `https://${HOST}/logo.svg`;
    const missing = `https://${HOST}/missing.png`;
    const { http } = fakeHttp({ [svgUrl]: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') });
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });

    expect(await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(svgUrl) })).toEqual([
      { url: svgUrl, status: 'rejected', reason: 'format' },
    ]);
    expect(await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(missing) })).toEqual([
      { url: missing, status: 'failed' },
    ]);
    expect(cache.usage().count).toBe(0);
  });

  it('an image that is already in the cache is not downloaded again, and two requests at the same time make one download', async () => {
    const { http, requested } = fakeHttp({ [iconUrl]: solidPng(8, 8, [0, 0, 255]) });
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });
    const source = { providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) };

    await Promise.all([cache.ingest(source), cache.ingest(source)]);
    await cache.ingest(source);

    expect(requested).toEqual([iconUrl]);
  });
});

describe('LRU limit', () => {
  it('when the cache is larger than the limit, the least used image goes out', async () => {
    const urls = ['a', 'b', 'c'].map((name) => `https://${HOST}/${name}.png`);
    const files = Object.fromEntries(urls.map((url, i) => [url, solidPng(32, 32, [i * 100, 50, 50])]));
    const { http } = fakeHttp(files);
    // Each stored image is a small PNG; the limit holds two of them.
    const probe = await open({ [PROVIDER]: { hosts: [HOST], http } }, { dataDir: join(dataDir, 'probe') });
    await probe.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(urls[0] ?? '') });
    const oneImage = probe.usage().bytes;

    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } }, { maxBytes: oneImage * 2 + oneImage / 2 });
    const ingest = (url: string) => cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(url) });
    const resolve = cache.resolverFor(priceInstance());
    const [a, b, c] = urls as [string, string, string];

    await ingest(a);
    await ingest(b);
    // A render uses `a`: now `b` is the least used image.
    expect(resolve({ url: a })).not.toBeNull();
    await ingest(c);

    expect(cache.usage().count).toBe(2);
    expect(resolve({ url: a })).not.toBeNull();
    expect(resolve({ url: b })).toBeNull();
    expect(resolve({ url: c })).not.toBeNull();
    // The file of the image that went out is deleted.
    const names = await nodeFs.readdir(join(dataDir, IMAGE_CACHE_FOLDER));
    expect(names.filter((name) => name.endsWith('.png'))).toHaveLength(2);
  });
});

describe('persistence', () => {
  it('the cache stays after a restart: the images resolve with no request', async () => {
    const first = fakeHttp({ [iconUrl]: solidPng(16, 16, [255, 0, 0]) });
    const before = await open({ [PROVIDER]: { hosts: [HOST], http: first.http } });
    const [outcome] = await before.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });
    const src = before.resolverFor(priceInstance())({ url: iconUrl });
    await before.flush();

    const second = fakeHttp({});
    const after = await open({ [PROVIDER]: { hosts: [HOST], http: second.http } });

    expect(after.resolverFor(priceInstance())({ url: iconUrl })).toBe(src);
    expect(await after.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) })).toEqual([outcome]);
    expect(second.requested).toEqual([]);
  });

  it('the LRU order stays after a restart', async () => {
    const urls = ['a', 'b', 'c'].map((name) => `https://${HOST}/${name}.png`);
    const { http } = fakeHttp(Object.fromEntries(urls.map((url, i) => [url, solidPng(32, 32, [i * 100, 50, 50])])));
    const [a, b, c] = urls as [string, string, string];
    const unlimited = await open({ [PROVIDER]: { hosts: [HOST], http } });
    await unlimited.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(a) });
    const oneImage = unlimited.usage().bytes;
    await unlimited.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(b) });
    unlimited.resolverFor(priceInstance())({ url: a }); // `b` is now the least used
    // A clean stop writes the order of the uses (a render does not write the index).
    await unlimited.flush();

    const restarted = await open({ [PROVIDER]: { hosts: [HOST], http } }, { maxBytes: oneImage * 2 + oneImage / 2 });
    await restarted.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(c) });
    const resolve = restarted.resolverFor(priceInstance());
    expect(resolve({ url: a })).not.toBeNull();
    expect(resolve({ url: b })).toBeNull();
    expect(resolve({ url: c })).not.toBeNull();
  });

  it('each image is readable by its hash (sha256 of the stored PNG); a hash that is not 64 hex characters reads nothing', async () => {
    const { http } = fakeHttp({ [iconUrl]: solidPng(8, 8, [0, 0, 255]) });
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });
    const [outcome] = await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });
    const hash = outcome?.status === 'cached' ? outcome.hash : '';

    const stored = cache.read(hash);
    expect(stored?.mediaType).toBe('image/png');
    expect(createHash('sha256').update(stored?.bytes ?? new Uint8Array()).digest('hex')).toBe(hash);
    const onDisk = await nodeFs.readFile(join(dataDir, IMAGE_CACHE_FOLDER, `${hash}.png`));
    expect(onDisk.equals(Buffer.from(stored?.bytes ?? new Uint8Array()))).toBe(true);
    expect(cache.read('../index')).toBeUndefined();
    expect(cache.read('0'.repeat(64))).toBeUndefined();
  });

  it('an index that is not valid gives an empty cache, and its image files are deleted', async () => {
    const { http } = fakeHttp({ [iconUrl]: solidPng(8, 8, [0, 0, 255]) });
    const before = await open({ [PROVIDER]: { hosts: [HOST], http } });
    await before.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });
    await before.flush();
    const folder = join(dataDir, IMAGE_CACHE_FOLDER);
    await nodeFs.writeFile(join(folder, IMAGE_INDEX_FILE), '{"formatVersion": 1, "images": [');

    const after = await open({ [PROVIDER]: { hosts: [HOST], http } });

    expect(after.usage()).toEqual({ count: 0, bytes: 0 });
    expect(await nodeFs.readdir(folder)).toEqual([IMAGE_INDEX_FILE]);
  });

  it('an image file that changed on disk is not served after a restart', async () => {
    const { http } = fakeHttp({ [iconUrl]: solidPng(8, 8, [0, 0, 255]) });
    const before = await open({ [PROVIDER]: { hosts: [HOST], http } });
    const [outcome] = await before.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });
    await before.flush();
    const hash = outcome?.status === 'cached' ? outcome.hash : '';
    await nodeFs.writeFile(join(dataDir, IMAGE_CACHE_FOLDER, `${hash}.png`), solidPng(8, 8, [255, 255, 255]));

    const after = await open({ [PROVIDER]: { hosts: [HOST], http } });

    expect(after.read(hash)).toBeUndefined();
    expect(after.resolverFor(priceInstance())({ url: iconUrl })).toBeNull();
  });

  it('a smaller limit at start-up keeps the most used images', async () => {
    const urls = ['a', 'b', 'c'].map((name) => `https://${HOST}/${name}.png`);
    const { http } = fakeHttp(Object.fromEntries(urls.map((url, i) => [url, solidPng(32, 32, [i * 100, 50, 50])])));
    const [a, b, c] = urls as [string, string, string];
    const before = await open({ [PROVIDER]: { hosts: [HOST], http } });
    for (const url of [a, b, c]) await before.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(url) });
    const oneImage = before.usage().bytes / 3;

    const after = await open({ [PROVIDER]: { hosts: [HOST], http } }, { maxBytes: oneImage * 2 + oneImage / 2 });
    const resolve = after.resolverFor(priceInstance());

    expect([resolve({ url: a }), resolve({ url: b }) !== null, resolve({ url: c }) !== null]).toEqual([null, true, true]);
    expect((await nodeFs.readdir(join(dataDir, IMAGE_CACHE_FOLDER))).filter((name) => name.endsWith('.png'))).toHaveLength(2);
  });
});

describe('atomic writes', () => {
  /** `node:fs/promises`, but `rename` fails while `failing(target)` is true. */
  const failingRename = (failing: (target: string) => boolean): ImageCacheFs => ({
    ...nodeImageCacheFs,
    rename: async (from, to) => {
      if (failing(to)) throw Object.assign(new Error('rename failed'), { code: 'EIO' });
      return nodeImageCacheFs.rename(from, to);
    },
  });

  it('a failed write of the image file leaves the previous files unchanged and caches nothing', async () => {
    const other = `https://${HOST}/other.png`;
    const { http } = fakeHttp({ [iconUrl]: solidPng(8, 8, [0, 0, 255]), [other]: solidPng(8, 8, [0, 255, 0]) });
    const first = await open({ [PROVIDER]: { hosts: [HOST], http } });
    await first.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(other) });
    const folder = join(dataDir, IMAGE_CACHE_FOLDER);
    const before = await nodeFs.readFile(join(folder, IMAGE_INDEX_FILE), 'utf8');

    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } }, { fs: failingRename((to) => to.endsWith('.png')) });
    expect(await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) })).toEqual([
      { url: iconUrl, status: 'failed' },
    ]);

    expect(cache.resolverFor(priceInstance())({ url: iconUrl })).toBeNull();
    expect(await nodeFs.readFile(join(folder, IMAGE_INDEX_FILE), 'utf8')).toBe(before);
    // No temporary file stays.
    expect((await nodeFs.readdir(folder)).some((name) => name.startsWith('.'))).toBe(false);
    const restarted = await open({ [PROVIDER]: { hosts: [HOST], http } });
    expect(restarted.resolverFor(priceInstance())({ url: other })).not.toBeNull();
    expect(restarted.resolverFor(priceInstance())({ url: iconUrl })).toBeNull();
  });

  it('a failed write of the index keeps the image in memory, and flush() writes the index again', async () => {
    const { http } = fakeHttp({ [iconUrl]: solidPng(8, 8, [0, 0, 255]) });
    let indexFails = true;
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } }, { fs: failingRename((to) => indexFails && to.endsWith(IMAGE_INDEX_FILE)) });

    const [outcome] = await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });
    expect(outcome?.status).toBe('cached');
    expect(cache.resolverFor(priceInstance())({ url: iconUrl })).not.toBeNull();

    indexFails = false;
    await cache.flush();
    const restarted = await open({ [PROVIDER]: { hosts: [HOST], http } });
    expect(restarted.resolverFor(priceInstance())({ url: iconUrl })).not.toBeNull();
  });
});

describe('URLs of one image', () => {
  it('the same image at many URLs keeps only the most recent URLs', async () => {
    const png = solidPng(8, 8, [0, 0, 255]);
    const signed = Array.from({ length: IMAGE_MAX_URLS + 2 }, (_, i) => `https://${HOST}/logo.png?sig=${i}`);
    const { http } = fakeHttp(Object.fromEntries(signed.map((url) => [url, png])));
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });
    for (const url of signed) await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(url) });

    const resolve = cache.resolverFor(priceInstance());
    expect(cache.usage().count).toBe(1);
    expect(signed.map((url) => resolve({ url }) !== null)).toEqual([false, false, ...Array<boolean>(IMAGE_MAX_URLS).fill(true)]);
  });
});


describe('the image at a URL can change', () => {
  it('a cached URL is downloaded again after IMAGE_MAX_AGE_MS, and the new image replaces the old one', async () => {
    const files: Record<string, Uint8Array> = { [iconUrl]: solidPng(8, 8, [255, 0, 0]) };
    const { http, requested } = fakeHttp(files);
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });
    const source = { providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) };
    const [first] = await cache.ingest(source);
    const resolve = cache.resolverFor(priceInstance());
    const firstSrc = resolve({ url: iconUrl });

    files[iconUrl] = solidPng(8, 8, [0, 0, 255]);
    clock.advanceMonotonic(IMAGE_MAX_AGE_MS - 1);
    expect(await cache.ingest(source)).toEqual([first]);
    expect(requested).toHaveLength(1);

    clock.advanceMonotonic(1);
    const [second] = await cache.ingest(source);
    expect(requested).toHaveLength(2);
    expect(second?.status === 'cached' && first?.status === 'cached' && second.hash !== first.hash).toBe(true);
    const src = resolve({ url: iconUrl });
    expect(src).not.toBe(firstSrc);
    expect([...decode(Buffer.from((src ?? '').split(',')[1] ?? '', 'base64')).data.slice(0, 4)]).toEqual([0, 0, 255, 255]);
    // The old image has no URL left: it goes out, also from the disk.
    expect(cache.usage().count).toBe(1);
    expect((await nodeFs.readdir(join(dataDir, IMAGE_CACHE_FOLDER))).filter((name) => name.endsWith('.png'))).toHaveLength(1);
  });

  it('when the new download fails, the previous image stays in use', async () => {
    const files: Record<string, Uint8Array> = { [iconUrl]: solidPng(8, 8, [255, 0, 0]) };
    const { http, requested } = fakeHttp(files);
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });
    const source = { providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) };
    const [first] = await cache.ingest(source);
    const src = cache.resolverFor(priceInstance())({ url: iconUrl });

    delete files[iconUrl];
    clock.advanceMonotonic(IMAGE_MAX_AGE_MS);
    expect(await cache.ingest(source)).toEqual([first]);
    expect(requested).toHaveLength(2);
    expect(cache.resolverFor(priceInstance())({ url: iconUrl })).toBe(src);
    // The failure waits before the next request, also for a cached URL.
    expect(await cache.ingest(source)).toEqual([first]);
    expect(requested).toHaveLength(2);
  });
});

describe('URLs that are not cached', () => {
  it('a rejected image is not downloaded again before IMAGE_RETRY_MAX_MS', async () => {
    const svgUrl = `https://${HOST}/logo.svg`;
    const { http, requested } = fakeHttp({ [svgUrl]: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') });
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });
    const source = { providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(svgUrl) };
    const rejected = [{ url: svgUrl, status: 'rejected', reason: 'format' }];

    expect(await cache.ingest(source)).toEqual(rejected);
    clock.advanceMonotonic(IMAGE_RETRY_MAX_MS - 1);
    expect(await cache.ingest(source)).toEqual(rejected);
    expect(requested).toHaveLength(1);

    clock.advanceMonotonic(1);
    expect(await cache.ingest(source)).toEqual(rejected);
    expect(requested).toHaveLength(2);
  });

  it('a failed request waits IMAGE_RETRY_FIRST_MS, then twice as long after each new failure', async () => {
    const missing = `https://${HOST}/missing.png`;
    const { http, requested } = fakeHttp({});
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } });
    const source = { providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(missing) };

    await cache.ingest(source);
    clock.advanceMonotonic(IMAGE_RETRY_FIRST_MS - 1);
    expect(await cache.ingest(source)).toEqual([{ url: missing, status: 'failed' }]);
    expect(requested).toHaveLength(1);
    clock.advanceMonotonic(1);
    await cache.ingest(source);
    expect(requested).toHaveLength(2);
    clock.advanceMonotonic(IMAGE_RETRY_FIRST_MS);
    await cache.ingest(source);
    expect(requested).toHaveLength(2);
    clock.advanceMonotonic(IMAGE_RETRY_FIRST_MS);
    await cache.ingest(source);
    expect(requested).toHaveLength(3);
  });
});

describe('a cached URL and a different provider', () => {
  it('a provider whose hosts do not have the host of a cached URL gets host_not_allowed', async () => {
    const { http } = fakeHttp({ [iconUrl]: solidPng(8, 8, [0, 0, 255]) });
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http }, [OTHER_PROVIDER]: { hosts: ['api.other.test'], http } });
    await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });

    expect(await cache.ingest({ providerId: OTHER_PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) })).toEqual([
      { url: iconUrl, status: 'host_not_allowed' },
    ]);
    expect(await cache.ingest({ providerId: 'absent' as ProviderId, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) })).toEqual([
      { url: iconUrl, status: 'no_provider' },
    ]);
  });
});

describe('start-up errors', () => {
  it('the cache opens when the start-up index write fails, and it keeps other names in its folder', async () => {
    const folder = join(dataDir, IMAGE_CACHE_FOLDER);
    await nodeFs.mkdir(join(folder, 'not-a-cache-file'), { recursive: true });
    await nodeFs.writeFile(join(folder, 'notes.txt'), 'keep');
    await nodeFs.writeFile(join(folder, IMAGE_INDEX_FILE), 'not json');
    await nodeFs.writeFile(join(folder, `.${IMAGE_INDEX_FILE}.tmp`), 'orphan');
    const { http } = fakeHttp({ [iconUrl]: solidPng(8, 8, [0, 0, 255]) });
    const readOnly: ImageCacheFs = {
      ...nodeImageCacheFs,
      rename: async () => {
        throw Object.assign(new Error('read-only'), { code: 'EROFS' });
      },
    };

    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } }, { fs: readOnly });
    expect(cache.usage()).toEqual({ count: 0, bytes: 0 });
    expect(await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) })).toEqual([
      { url: iconUrl, status: 'failed' },
    ]);

    // With a working disk, the orphan file goes out and the other names stay.
    await open({ [PROVIDER]: { hosts: [HOST], http } });
    expect((await nodeFs.readdir(folder)).sort()).toEqual([IMAGE_INDEX_FILE, 'not-a-cache-file', 'notes.txt']);
  });

  it('an image file that cannot be read at start-up (not ENOENT) is not deleted, and the next start loads it', async () => {
    const { http } = fakeHttp({ [iconUrl]: solidPng(8, 8, [0, 0, 255]), [`https://${HOST}/other.png`]: solidPng(8, 8, [0, 255, 0]) });
    const before = await open({ [PROVIDER]: { hosts: [HOST], http } });
    await before.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(iconUrl) });
    const src = before.resolverFor(priceInstance())({ url: iconUrl });
    await before.flush();

    const failingRead: ImageCacheFs = {
      ...nodeImageCacheFs,
      readFile: async (path) => {
        if (path.endsWith('.png')) throw Object.assign(new Error('io'), { code: 'EIO' });
        return nodeImageCacheFs.readFile(path);
      },
    };
    const during = await open({ [PROVIDER]: { hosts: [HOST], http } }, { fs: failingRead });
    expect(during.resolverFor(priceInstance())({ url: iconUrl })).toBeNull();
    // An add writes the index and prunes: the file that could not be read stays.
    await during.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(`https://${HOST}/other.png`) });

    const after = await open({ [PROVIDER]: { hosts: [HOST], http } });
    expect(after.resolverFor(priceInstance())({ url: iconUrl })).toBe(src);
  });
});

describe('the order of the uses and an index write in progress', () => {
  it('a use during an index write is written by flush()', async () => {
    const urls = ['a', 'b', 'c'].map((name) => `https://${HOST}/${name}.png`);
    const { http } = fakeHttp(Object.fromEntries(urls.map((url, i) => [url, solidPng(32, 32, [i * 100, 50, 50])])));
    const [a, b, c] = urls as [string, string, string];
    let gate: (() => void) | undefined;
    let entered: (() => void) | undefined;
    const slowIndex: ImageCacheFs = {
      ...nodeImageCacheFs,
      rename: async (from, to) => {
        if (gate === undefined && entered !== undefined && to.endsWith(IMAGE_INDEX_FILE)) {
          await new Promise<void>((resolve) => {
            gate = resolve;
            entered?.();
          });
        }
        return nodeImageCacheFs.rename(from, to);
      },
    };
    const cache = await open({ [PROVIDER]: { hosts: [HOST], http } }, { fs: slowIndex });
    await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(a) });
    const oneImage = cache.usage().bytes;
    await cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(b) });

    // `a` is used while the index write of the add of `c` waits: now `b` is the least used.
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const adding = cache.ingest({ providerId: PROVIDER, capabilityId: QUOTE, data: quoteWithIcon(c) });
    await waiting;
    cache.resolverFor(priceInstance())({ url: a });
    gate?.();
    await adding;
    await cache.flush();

    const restarted = await open({ [PROVIDER]: { hosts: [HOST], http } }, { maxBytes: oneImage * 2 + oneImage / 2 });
    const resolve = restarted.resolverFor(priceInstance());
    expect([resolve({ url: a }) !== null, resolve({ url: b }) !== null, resolve({ url: c }) !== null]).toEqual([true, false, true]);
  });
});
