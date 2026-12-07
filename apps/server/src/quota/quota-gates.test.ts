import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { marketQuote } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth, type ProviderQuota } from '@magicdashboard/sdk/manifest';
import { defineProvider, runProvider, z, type HttpClient, type HttpResponse } from '@magicdashboard/sdk/provider';
import type { ProviderId } from '@magicdashboard/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFakeClock, type FakeClock } from '../clock/fake-clock.js';
import { createFakeTimers } from '../clock/fake-timers.js';
import { createLogger } from '../logger/logger.js';
import type { StoreFs } from '../store/atomic-file.js';
import { STORE_FILES, openJsonStore } from '../store/json-store.js';
import { QUOTA_MAX_BLOCK_MS, createQuotaGates, quotaGroupOf } from './quota-gates.js';

let dataDir: string;

beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-quota-'));
});

afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const widgets = { get: () => undefined, list: () => [] };
const providerId = 'small-quota' as ProviderId;

/** The test manifest of the card 2.7 acceptance: a small monthly quota. */
const smallQuotaManifest = defineProviderManifest({
  id: providerId,
  name: { es: 'Cuota pequeña', en: 'Small quota' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['api.example.com'],
  quota: { perMonth: 3 },
  provides: [marketQuote],
});

const smallQuotaProvider = defineProvider(smallQuotaManifest, {
  fetch: {
    [marketQuote.id]: async ({ http }) => {
      const res = await http.get('https://api.example.com/price');
      return { ...marketQuote.examples.full, price: ((await res.json()) as { usd: number }).usd };
    },
  },
});

const okResponse = (): HttpResponse => ({
  status: 200,
  headers: {},
  text: () => Promise.resolve('{"usd":1}'),
  json: () => Promise.resolve({ usd: 1 }),
  bytes: () => Promise.resolve(new Uint8Array()),
});

/** An `HttpClient` that counts the requests that reach the network. */
const countingClient = () => {
  const counter = { requests: 0 };
  const client: HttpClient = {
    request: () => {
      counter.requests += 1;
      return Promise.resolve(okResponse());
    },
  };
  return { client, counter };
};

/** The server parts of one process: the store, the clock and the gates. */
const startProcess = async (clock: FakeClock = createFakeClock({ wall: '2026-12-07T10:00:00Z' }), fs?: StoreFs) => {
  const { store } = await openJsonStore({ dataDir, widgets, ...(fs === undefined ? {} : { fs }) });
  const logger = createLogger({ clock, level: 'silent' });
  const gates = createQuotaGates({ clock, counters: store.quotaCounters, logger });
  return { store, clock, gates, timers: createFakeTimers(clock) };
};

const runOnce = (process: Awaited<ReturnType<typeof startProcess>>, client: HttpClient) =>
  runProvider(smallQuotaProvider, marketQuote, {
    query: { symbol: 'BTC' },
    config: {},
    http: client,
    timers: process.timers,
    quota: process.gates.gateFor(providerId, undefined, smallQuotaManifest.quota),
  });

const readCounters = async () => JSON.parse(await nodeFs.readFile(join(dataDir, STORE_FILES.quotaCounters), 'utf8')) as unknown;

describe('quota gates (card 2.7)', () => {
  it('with a small monthly quota, the requests never pass the quota, and the count stays after a restart', async () => {
    const first = await startProcess();
    const { client, counter } = countingClient();
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await runOnce(first, client));

    expect(counter.requests).toBe(3);
    expect(results.map((result) => (result.ok ? 'ok' : result.error.code))).toEqual(['ok', 'ok', 'ok', 'rate_limited', 'rate_limited']);
    expect(await readCounters()).toEqual({ counters: [{ group: quotaGroupOf(providerId, undefined), month: '2026-12', used: 3 }] });

    // A restart: a new process reads the count from the store, and sends no request.
    const second = await startProcess(createFakeClock({ wall: '2026-12-20T10:00:00Z' }));
    const after = await runOnce(second, client);
    expect(counter.requests).toBe(3);
    // The wait of the refusal is the time to the next UTC month (2027-01-01T00:00:00Z).
    expect(after).toMatchObject({ ok: false, error: { code: 'rate_limited' }, retryAfterMs: Date.UTC(2027, 0, 1) - Date.UTC(2026, 11, 20, 10) });
  });

  it('a new UTC month starts the count again', async () => {
    const clock = createFakeClock({ wall: '2026-12-31T23:59:00Z' });
    const process = await startProcess(clock);
    const { client, counter } = countingClient();
    for (let i = 0; i < 4; i++) await runOnce(process, client);
    expect(counter.requests).toBe(3);

    clock.advanceWall(60_000);
    expect(await runOnce(process, client)).toMatchObject({ ok: true });
    expect(await readCounters()).toEqual({ counters: [{ group: quotaGroupOf(providerId, undefined), month: '2027-01', used: 1 }] });
  });

  it('a clock that goes back to an earlier month does not reset the count', async () => {
    const clock = createFakeClock({ wall: '2026-12-02T00:00:00Z' });
    const process = await startProcess(clock);
    const { client, counter } = countingClient();
    for (let i = 0; i < 3; i++) await runOnce(process, client);

    clock.setWall('2026-11-30T00:00:00Z');
    expect(await runOnce(process, client)).toMatchObject({ ok: false, error: { code: 'rate_limited' } });
    expect(counter.requests).toBe(3);
  });

  it('a saved month more than one month after the clock (a wrong time source) does not stop the provider for months', async () => {
    const clock = createFakeClock({ wall: '2027-06-10T00:00:00Z' });
    const process = await startProcess(clock);
    const { client, counter } = countingClient();
    for (let i = 0; i < 3; i++) await runOnce(process, client);
    expect(counter.requests).toBe(3);

    // The clock comes back from the wrong jump to the real month: the count starts again.
    clock.setWall('2026-12-10T00:00:00Z');
    expect(await runOnce(process, client)).toMatchObject({ ok: true });
    expect(process.store.quotaCounters.get(quotaGroupOf(providerId, undefined))).toEqual({ month: '2026-12', used: 1 });
  });

  it('two requests at the same time with one unit left: only one reaches the network', async () => {
    const process = await startProcess();
    const { client, counter } = countingClient();
    await runOnce(process, client);
    await runOnce(process, client);

    const results = await Promise.all([runOnce(process, client), runOnce(process, client)]);
    expect(counter.requests).toBe(3);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
  });

  it('with an unsynced clock the month is not known: no request', async () => {
    let synced = false;
    const process = await startProcess(createFakeClock({ wall: '2026-12-07T10:00:00Z', timeSync: { isSynced: () => synced } }));
    const { client, counter } = countingClient();
    expect(await runOnce(process, client)).toMatchObject({ ok: false, error: { code: 'rate_limited' } });
    expect(counter.requests).toBe(0);
    synced = true;
    expect(await runOnce(process, client)).toMatchObject({ ok: true });
  });

  it('a count that cannot be saved sends no request', async () => {
    let failRename = false;
    const fs: StoreFs = {
      ...nodeFs,
      open: (path, flags) => nodeFs.open(path, flags),
      rename: (from, to) => (failRename ? Promise.reject(Object.assign(new Error('disk full'), { code: 'ENOSPC' })) : nodeFs.rename(from, to)),
    };
    const process = await startProcess(undefined, fs);
    failRename = true;
    const { client, counter } = countingClient();
    expect(await runOnce(process, client)).toMatchObject({ ok: false, error: { code: 'rate_limited' } });
    expect(counter.requests).toBe(0);

    failRename = false;
    expect(await runOnce(process, client)).toMatchObject({ ok: true });
    expect(process.store.quotaCounters.get(quotaGroupOf(providerId, undefined))).toEqual({ month: '2026-12', used: 1 });
  });

  it('a perMinute quota counts in memory on the monotonic time and writes nothing to the SD card', async () => {
    const process = await startProcess();
    const quota: ProviderQuota = { perMinute: 2 };
    const gate = process.gates.gateFor('per-minute' as ProviderId, undefined, quota);
    expect((await gate.take()).ok).toBe(true);
    process.clock.advanceMonotonic(10_000);
    expect((await gate.take()).ok).toBe(true);
    expect(await gate.take()).toEqual({ ok: false, retryAfterMs: 50_000 });

    process.clock.advanceMonotonic(50_000);
    expect((await gate.take()).ok).toBe(true);
    await expect(nodeFs.access(join(dataDir, STORE_FILES.quotaCounters))).rejects.toThrow();
  });

  it('blockFor (a 429 with Retry-After) stops all the keys of the (provider, connection) until the wait ends', async () => {
    const process = await startProcess();
    const gateA = process.gates.gateFor('shared' as ProviderId, undefined, {});
    const gateB = process.gates.gateFor('shared' as ProviderId, undefined, {});
    const other = process.gates.gateFor('other' as ProviderId, undefined, {});
    gateA.blockFor(30_000);
    expect(await gateB.take()).toEqual({ ok: false, retryAfterMs: 30_000 });
    expect((await other.take()).ok).toBe(true);
    process.clock.advanceMonotonic(30_000);
    expect((await gateB.take()).ok).toBe(true);
  });

  it('a Retry-After of one year blocks the gate for at most QUOTA_MAX_BLOCK_MS', async () => {
    const process = await startProcess();
    const gate = process.gates.gateFor('shared' as ProviderId, undefined, {});
    gate.blockFor(365 * 24 * 60 * 60 * 1000);
    expect(await gate.take()).toEqual({ ok: false, retryAfterMs: QUOTA_MAX_BLOCK_MS });
    process.clock.advanceMonotonic(QUOTA_MAX_BLOCK_MS);
    expect((await gate.take()).ok).toBe(true);
  });

  it('a store of format 1 without the counter file opens with no count', async () => {
    const first = await startProcess();
    await nodeFs.rm(join(dataDir, STORE_FILES.quotaCounters), { force: true });
    expect(first.store.quotaCounters.get(quotaGroupOf(providerId, undefined))).toBeUndefined();
    const { store } = await openJsonStore({ dataDir, widgets });
    expect(store.quotaCounters.get(quotaGroupOf(providerId, undefined))).toBeUndefined();
    expect(JSON.parse(await nodeFs.readFile(join(dataDir, STORE_FILES.meta), 'utf8'))).toEqual({ formatVersion: 1 });
  });

  it('a counter file that is not valid stops the start-up and names the file', async () => {
    await startProcess();
    await nodeFs.writeFile(join(dataDir, STORE_FILES.quotaCounters), JSON.stringify({ counters: [{ group: 'x', month: '2026-13', used: 1 }] }));
    await expect(openJsonStore({ dataDir, widgets })).rejects.toThrow(STORE_FILES.quotaCounters);
  });
});
