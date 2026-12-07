import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { marketQuote } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth } from '@magicdashboard/sdk/manifest';
import { defineProvider, ProviderError, z, type HttpClient, type HttpResponse } from '@magicdashboard/sdk/provider';
import type { Clock, Dashboard, DashboardId } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { decode, encode } from 'fast-png';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFakeClock } from './clock/fake-clock.js';
import { createFakeTimers, type FakeTimers } from './clock/fake-timers.js';
import type { ServerConfig } from './config/server-config.js';
import { IMAGE_CACHE_FOLDER } from './images/image-cache.js';
import type { NetworkSources } from './network/network-monitor.js';
import { FRAME_FILE, createServer, type Server } from './server.js';
import { openJsonStore } from './store/json-store.js';

// Card 2.17, RFP scenario 3 (offline start-up and network failures). The real server parts on a
// temporary `dataDir`: the JSON store, the snapshot store, the image cache, the scheduler, the
// coordinator and the file adapter. Only the edges are fake: the clock and the timers, the
// sources of the network monitor of card 2.4 (the default route of `/proc/net/route`), and the
// transport of the provider (a network that the test cuts with the same "cable").

const S = 1000;
const MIN = 60 * S;
/** The wall-clock time at the monotonic time 0 of the first run. */
const START_MS = Date.parse('2026-12-05T10:00:00.000Z');
const QUOTE_URL = 'https://quotes.test/btc';
const ICON_URL = 'https://icons.test/btc.png';
/** The color of the icon: not a theme color, so its pixels in the frame come only from the cached image. */
const ICON_RGB = [0, 200, 0] as const;
const INSTANCE_ID = 'btc';
/** The wall-clock time of the first request: after the jitter of 15 s. */
const OBSERVED_AT = '2026-12-05T10:00:15.000Z';

const dashboard = {
  schemaVersion: 1,
  id: 'offline' as DashboardId,
  name: 'offline',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [
    {
      instanceId: INSTANCE_ID,
      widgetType: 'price',
      widgetVersion: 1,
      layout: { x: 40, y: 40, w: 480, h: 240, zIndex: 0 },
      config: { changeWindow: '24h' },
      bindings: { quote: { providerId: 'offline-quotes', query: { symbol: 'BTC', currency: 'USD' } } },
    },
  ],
  updatedAt: new Date(START_MS).toISOString(),
} as unknown as Dashboard;

/** A provider that requests its price and gives an icon on a second host of its manifest. */
const quotesProvider = defineProvider(
  defineProviderManifest({
    id: 'offline-quotes',
    name: { es: 'Cotizaciones de prueba', en: 'Test quotes' },
    auth: noAuth(),
    configSchema: z.object({}),
    hosts: ['quotes.test', 'icons.test'],
    quota: {},
    provides: [marketQuote],
  }),
  {
    fetch: {
      [marketQuote.id]: async ({ http }) => {
        const body = (await (await http.get(QUOTE_URL)).json()) as { price: number };
        return { symbol: 'BTC', price: body.price, currency: 'USD', change: { '24h': 1.5 }, icon: { url: ICON_URL, w: 64, h: 64 } };
      },
    },
  },
);

const iconPng = (() => {
  const data = new Uint8Array(64 * 64 * 4);
  for (let index = 0; index < data.length; index += 4) data.set([...ICON_RGB, 255], index);
  return encode({ width: 64, height: 64, data, channels: 4, depth: 8 });
})();

/**
 * The network of the test: one "cable" for the network monitor and for the transport. With the
 * cable out, each request fails with a network error (it would show as `lastError`).
 */
const fakeNetwork = () => {
  const cable = { in: true };
  const quote = { price: 97_000 };
  const requests: string[] = [];
  const response = (status: number, body: Uint8Array): HttpResponse => ({
    status,
    headers: {},
    text: () => Promise.resolve(Buffer.from(body).toString('utf8')),
    json: () => Promise.resolve(JSON.parse(Buffer.from(body).toString('utf8')) as unknown),
    bytes: () => Promise.resolve(body),
  });
  const client: HttpClient = {
    request: (url) => {
      requests.push(url);
      if (!cable.in) return Promise.reject(new ProviderError('network', 'The request failed before a response.'));
      if (url === QUOTE_URL) return Promise.resolve(response(200, Buffer.from(JSON.stringify(quote))));
      if (url === ICON_URL) return Promise.resolve(response(200, iconPng));
      return Promise.resolve(response(404, new Uint8Array()));
    },
  };
  const HEADER = 'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT';
  const DEFAULT_ROUTE = 'eth0\t00000000\t0101A8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0';
  const sources: NetworkSources = {
    readRoutes: () => `${HEADER}\n${cable.in ? `${DEFAULT_ROUTE}\n` : ''}`,
    interfaces: () => ({ eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: '02:00:00:00:00:01', cidr: '192.168.1.20/24' }] }),
    operState: () => (cable.in ? 'up' : 'down'),
  };
  return { cable, quote, requests, client, sources };
};
type FakeNetwork = ReturnType<typeof fakeNetwork>;

let dataDir: string;
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-offline-'));
  const { store } = await openJsonStore({ dataDir, widgets: registry });
  await store.dashboards.put(dashboard);
  // A fixed locale and time zone: the stale badge shows the time of the data.
  await store.deviceSettings.set({ activeDashboardId: dashboard.id, dashboardOrder: [dashboard.id], locale: 'en-US', timeZone: 'UTC' });
});
afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const config: () => ServerConfig = () => ({
  port: 0,
  bindHost: '127.0.0.1',
  allowedHosts: ['localhost'],
  dataDir,
  profile: 'file',
  simulateHatE: false,
  python: '/usr/bin/python3',
  hatEFast: false,
  environment: 'development',
});

type Run = { server: Server; timers: FakeTimers; logs: () => Record<string, unknown>[] };

/** One boot of the device: a new boot id, the monotonic time from 0, and the wall clock at `wallStartMs`. */
const boot = async (network: FakeNetwork, options: { bootId: string; wallStartMs: number; synced?: boolean }): Promise<Run> => {
  const fake = createFakeClock({ bootId: options.bootId, timeSync: { isSynced: () => options.synced ?? true } });
  const timers = createFakeTimers(fake);
  // The wall clock moves with the monotonic time (the fake timers move only the monotonic time).
  const clock: Clock = { ...fake, wallNow: () => new Date(options.wallStartMs + fake.monotonicNow()) };
  const chunks: string[] = [];
  const server = await createServer({
    config: config(),
    clock,
    timers,
    random: () => 0.5,
    logLevel: 'debug',
    logDestination: { write: (chunk: string) => void chunks.push(chunk) },
    providers: () => [quotesProvider],
    http: () => network.client,
    networkSources: network.sources,
  });
  const logs = () =>
    chunks
      .join('')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  await server.start();
  return { server, timers, logs };
};

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Moves the fake monotonic time by `ms`, one second at a time, and lets the work of each second end. */
const advance = async ({ server, timers }: Run, ms: number) => {
  for (let done = 0; done < ms; done += S) {
    timers.advance(Math.min(S, ms - done));
    for (let round = 0; round < 4; round += 1) {
      await tick();
      await server.scheduler.settled();
      await server.coordinator.settled();
      await server.settings.settled();
    }
  }
};

/** The hashes of the frames that the coordinator rendered, in order. */
const renderedHashes = (run: Run) => run.logs().flatMap((line) => (line['msg'] === 'render done' ? [line['hash'] as string] : []));
const presents = (run: Run) => run.logs().filter((line) => line['msg'] === 'present done').length;

type Slot = { status: string; value?: { price: number; icon?: unknown }; observedAt?: string; lastError?: unknown };
const slotOf = async ({ server }: Run): Promise<Slot | undefined> => {
  const response = await server.api.inject({ method: 'GET', url: `/api/data/${INSTANCE_ID}`, headers: { host: 'localhost' } });
  expect(response.statusCode).toBe(200);
  return response.json<{ slots: Record<string, Slot> }>().slots['quote'];
};

/** The number of pixels of the icon color in the frame file. */
const iconPixels = async () => {
  const png = decode(await nodeFs.readFile(join(dataDir, FRAME_FILE)));
  let count = 0;
  for (let index = 0; index < png.data.length; index += png.channels) {
    if (png.data[index] === ICON_RGB[0] && png.data[index + 1] === ICON_RGB[1] && png.data[index + 2] === ICON_RGB[2]) count += 1;
  }
  return count;
};

const cachedImageFiles = async () => (await nodeFs.readdir(join(dataDir, IMAGE_CACHE_FOLDER))).filter((file) => file.endsWith('.png'));

/**
 * The first boot with the network: the data and the icon come in, then the cable goes out and
 * the device runs 20 min offline. The server is stopped at the end.
 */
const onlineThenOffline = async (network: FakeNetwork) => {
  const run = await boot(network, { bootId: 'boot-online', wallStartMs: START_MS });
  // The jitter of the first request (15 s with random 0.5), then the coalescing window (10 s).
  await advance(run, 40 * S);
  const freshHash = renderedHashes(run).at(-1);
  const freshIconPixels = await iconPixels();
  const freshSlot = await slotOf(run);
  const onlineRequests = [...network.requests];

  network.cable.in = false;
  await advance(run, 20 * MIN);
  const staleHash = renderedHashes(run).at(-1);
  const staleSlot = await slotOf(run);
  const staleIconPixels = await iconPixels();
  const offlineRequests = network.requests.slice(onlineRequests.length);
  await run.server.stop();
  return { run, freshHash, freshIconPixels, freshSlot, onlineRequests, staleHash, staleSlot, staleIconPixels, offlineRequests };
};

describe('offline start-up and network failures (card 2.17, RFP scenario 3)', () => {
  it('online, the data and the icon are cached; offline, there is no request, the last frame stays and the slot becomes stale after maxAgeMs', async () => {
    const network = fakeNetwork();
    const first = await onlineThenOffline(network);

    // Online: one request for the price and one download of the icon; the frame has the icon.
    expect(first.onlineRequests).toEqual([QUOTE_URL, ICON_URL]);
    expect(first.freshSlot).toMatchObject({ status: 'ok', value: { price: 97_000 } });
    expect(await cachedImageFiles()).toHaveLength(1);
    expect(first.freshIconPixels).toBeGreaterThan(50);

    // Offline: no request in 20 min, so no `lastError`. The price expired (maxAgeMs 15 min):
    // the slot is stale with the last value, and a new frame shows it with the icon (the badge).
    expect(first.offlineRequests).toEqual([]);
    expect(first.staleSlot).toMatchObject({ status: 'stale', value: { price: 97_000 }, observedAt: OBSERVED_AT });
    expect(first.staleSlot?.lastError).toBeUndefined();
    expect(first.staleHash).toBeDefined();
    expect(first.staleHash).not.toBe(first.freshHash);
    expect(first.staleIconPixels).toBe(first.freshIconPixels);
    // After the loading frame of the start-up, the frame changes two times only: the data, then
    // the stale status (the regression of card 2.17: the stale render in the same minute as the
    // expiry gave the fresh frame again, so the badge never showed while offline).
    expect(renderedHashes(first.run).slice(1)).toEqual([first.freshHash, first.staleHash]);
    expect(presents(first.run)).toBe(3);
  });

  it('an offline start-up with a synced clock shows the last dashboard from the cached snapshot and the cached icon, with no request', async () => {
    const network = fakeNetwork();
    const first = await onlineThenOffline(network);
    const requestsBefore = network.requests.length;
    // The frame file of the first boot goes away: the frame below is a new present.
    await nodeFs.rm(join(dataDir, FRAME_FILE));

    // The device starts again 10 min later (the same day), with the cable still out.
    const second = await boot(network, { bootId: 'boot-offline', wallStartMs: START_MS + 30 * MIN });
    await advance(second, 20 * S);

    expect(network.requests.length).toBe(requestsBefore);
    expect(await slotOf(second)).toMatchObject({ status: 'stale', value: { price: 97_000 }, observedAt: OBSERVED_AT });
    expect(presents(second)).toBe(1);
    // The same frame as the last frame before the restart: the stale price with its badge and the icon.
    expect(renderedHashes(second)).toEqual([first.staleHash]);
    expect(await iconPixels()).toBe(first.staleIconPixels);
    await second.server.stop();
  });

  it('an offline start-up with an unsynced clock (no RTC, no NTP) still shows the last value and the cached icon, with no request', async () => {
    const network = fakeNetwork();
    const first = await onlineThenOffline(network);
    const requestsBefore = network.requests.length;
    await nodeFs.rm(join(dataDir, FRAME_FILE));

    // A Pi without a hardware clock boots offline with a wrong wall clock that is not synced.
    const second = await boot(network, { bootId: 'boot-unsynced', wallStartMs: Date.parse('2026-01-01T00:00:00.000Z'), synced: false });
    await advance(second, 20 * S);

    expect(network.requests.length).toBe(requestsBefore);
    const slot = await slotOf(second);
    // With no synced time the age cannot be measured (`ctx.now` is null) and there is no
    // `lastError`: the slot is `ok` with the cached value; the frame has the "time not synced"
    // indicator in place of the stale badge, so it is not the stale frame of the first boot.
    expect(slot).toMatchObject({ status: 'ok', value: { price: 97_000 } });
    expect(presents(second)).toBe(1);
    expect(renderedHashes(second)).toHaveLength(1);
    expect(renderedHashes(second)[0]).not.toBe(first.staleHash);
    expect(renderedHashes(second)[0]).not.toBe(first.freshHash);
    expect(await iconPixels()).toBe(first.staleIconPixels);
    await second.server.stop();
  });

  it('when the network comes back after an offline start-up, the expired price is requested and the frame updates, and the cached icon is not downloaded again', async () => {
    const network = fakeNetwork();
    const first = await onlineThenOffline(network);
    const second = await boot(network, { bootId: 'boot-offline', wallStartMs: START_MS + 30 * MIN });
    await advance(second, 20 * S);
    expect(renderedHashes(second)).toEqual([first.staleHash]);
    const requestsBefore = network.requests.length;

    // The cable goes in; the price changed in the meantime.
    network.quote.price = 98_000;
    network.cable.in = true;
    // The monitor debounce (10 s), the jitter (15 s with random 0.5) and the coalescing window (10 s).
    await advance(second, 60 * S);

    expect(network.requests.slice(requestsBefore)).toEqual([QUOTE_URL]);
    expect(await slotOf(second)).toMatchObject({ status: 'ok', value: { price: 98_000 } });
    const hashes = renderedHashes(second);
    expect(hashes).toHaveLength(2);
    expect(hashes[1]).not.toBe(first.staleHash);
    expect(hashes[1]).not.toBe(first.freshHash);
    expect(presents(second)).toBe(2);
    expect(await iconPixels()).toBe(first.freshIconPixels);
    await second.server.stop();
  });
});
