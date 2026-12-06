import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { loadFonts, renderDashboard, type Rasterize, type SyncRasterize } from '@magicdashboard/renderer';
import { fileProfile } from '@magicdashboard/display';
import { mockProviders, systemTimers } from '@magicdashboard/sdk/provider';
import type { Dashboard } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';

import { createDevelopmentNetworkStatus } from '../network/network-status.js';
import { capabilitiesOf } from '../providers/provider-set.js';
import { createSystemProvider } from '../providers/system-provider.js';
import { welcomeDashboard } from '../system/welcome-dashboard.js';
import { readBenchmarkDashboard, slotsOf } from './data.js';
import { isRasterizerName, loadRasterizer, type RasterizerName } from './rasterizers.js';
import type { RenderReport } from './outcome.js';
import { sharedNow, type Interval } from './stats.js';

// A child process of the benchmark of card 1.40 (`main.js` starts it, one process for each
// rasterizer and each mode, so each measure is cold). It imports no rasterizer before
// `loadRasterizer`, and it gives the server the rasterizer of the run, also for the image cache:
// so the server never loads `@resvg/resvg-js` in the run of another rasterizer.
//
//   direct  renders the benchmark dashboard (start-up), then the welcome dashboard (dashboard
//           change), then the benchmark dashboard again (warm), with `renderDashboard`.
//   server  starts the real server (`createServer`) with the rasterizer, on a free port of
//           127.0.0.1 and a temporary data folder; the parent polls `/api/health` and changes the
//           dashboard through the API. The child reports each render interval (from the log lines
//           of the coordinator).
//
// The messages go to the parent through the IPC channel of `child_process.fork`.

/**
 * Sends a message to the parent. The promise resolves when the message is written to the IPC
 * channel: the child must not close the channel (`disconnect`) before, or a large message is lost.
 */
const send = (message: unknown): Promise<void> =>
  new Promise((resolveSend, rejectSend) => {
    if (process.send === undefined) {
      process.stdout.write(`${JSON.stringify(message)}\n`);
      resolveSend();
    } else process.send(message, undefined, {}, (error) => (error === null ? resolveSend() : rejectSend(error)));
  });

/** The memory of this process at the end, in bytes. `maxRSS` of libuv is in KiB on Linux and macOS. */
const memory = () => ({ maxRssBytes: process.resourceUsage().maxRSS * 1024, rssBytes: process.memoryUsage().rss });

const benchmarkCtx = { now: new Date('2026-12-04T12:00:00Z'), locale: 'en-US', timeZone: 'UTC' } as const;

type TileTime = { readonly instanceId: string; readonly widgetType: string; readonly w: number; readonly h: number; readonly totalMs: number; readonly rasterizeMs: number };
type FrameTime = { readonly frameMs: number; readonly tiles: readonly TileTime[]; readonly tileErrors: readonly string[] };

/**
 * Renders a dashboard and measures each tile: the tiles are drawn one after the other, and each
 * tile ends with one call of the rasterizer, so the time of a tile is the time from the end of the
 * previous tile to the end of its rasterizer call (Satori + rasterizer).
 */
const timedFrame = async (dashboard: Dashboard, rasterize: Rasterize, fonts: Awaited<ReturnType<typeof loadFonts>>, providers: Parameters<typeof slotsOf>[1]['providers']): Promise<FrameTime> => {
  const slots = await slotsOf(dashboard, { registry, providers, timers: systemTimers(), ctx: benchmarkCtx });
  const calls: Interval[] = [];
  const timed: Rasterize = async (svg, w, h) => {
    const start = performance.now();
    const rgba = await rasterize(svg, w, h);
    calls.push({ start, end: performance.now() });
    return rgba;
  };
  const tileErrors: string[] = [];
  const start = performance.now();
  await renderDashboard(dashboard, slots, {
    registry,
    theme: fileProfile.theme,
    fonts,
    // No images: the widgets of the benchmark dashboard have none (the image cache is not measured).
    assetsFor: () => ({
      resolve: () => null,
      local: (file) => {
        throw new Error(`the benchmark does not serve the local file "${file}" of a widget`);
      },
    }),
    ctx: benchmarkCtx,
    rasterize: timed,
    onTileError: (instanceId) => tileErrors.push(instanceId),
  });
  const frameMs = performance.now() - start;
  // With an error tile, a tile has two calls: the times of the tiles are not known.
  const tiles =
    tileErrors.length > 0 || calls.length !== dashboard.widgets.length
      ? []
      : dashboard.widgets.map((instance, index) => {
          const call = calls[index] as Interval;
          const previousEnd = index === 0 ? start : (calls[index - 1] as Interval).end;
          return { instanceId: instance.instanceId, widgetType: instance.widgetType, w: instance.layout.w, h: instance.layout.h, totalMs: call.end - previousEnd, rasterizeMs: call.end - call.start };
        });
  return { frameMs, tiles, tileErrors };
};

const providersOf = () => {
  const timers = systemTimers();
  const system = createSystemProvider({ network: createDevelopmentNetworkStatus(), timeSync: { isSynced: () => true }, version: '0.0.0', adminUrl: 'http://magicdashboard.local:8080/' });
  return [...mockProviders(capabilitiesOf(registry), { timers }), system];
};

async function direct(name: RasterizerName, dashboardFile: string, warmRuns: number): Promise<void> {
  const loaded = await loadRasterizer(name);
  const fontsStart = performance.now();
  const fonts = await loadFonts();
  const fontsMs = performance.now() - fontsStart;
  const providers = providersOf();
  const benchmark = await readBenchmarkDashboard(dashboardFile, registry);
  const welcome = welcomeDashboard({ registry, updatedAt: benchmarkCtx.now.toISOString() });

  const startup = await timedFrame(benchmark, loaded.rasterize, fonts, providers);
  const firstFrameSinceProcessStartMs = performance.now();
  const change = await timedFrame(welcome, loaded.rasterize, fonts, providers);
  const warm: number[] = [];
  const warmTileErrors: (readonly string[])[] = [];
  for (let run = 0; run < warmRuns; run++) {
    const frame = await timedFrame(benchmark, loaded.rasterize, fonts, providers);
    warm.push(frame.frameMs);
    warmTileErrors.push(frame.tileErrors);
  }
  await send({ type: 'result', mode: 'direct', rasterizer: name, loadMs: loaded.loadMs, initMs: loaded.initMs, fontsMs, firstFrameSinceProcessStartMs, startup, change, warmFrameMs: warm, warmTileErrors, memory: memory() });
}

async function server(name: RasterizerName, dashboardFile: string): Promise<void> {
  const loaded = await loadRasterizer(name);
  // The server module loads `@resvg/resvg-js` only for a port that it does not get: this child
  // gives both, so the server run of resvg-wasm or sharp never loads (or crashes on) resvg-js.
  const { createServer } = await import('../server.js');
  const { createHostClock } = await import('../clock/host-clock.js');
  const { createDevelopmentTimeSync } = await import('../clock/time-sync.js');
  const benchmark = await readBenchmarkDashboard(dashboardFile, registry);
  const welcome = welcomeDashboard({ registry, updatedAt: benchmarkCtx.now.toISOString() });

  const dataDir = await mkdtemp(join(tmpdir(), 'magicdashboard-bench-'));
  const renders: RenderReport[] = [];
  let current: { start: number; dashboardId: string | null; tileErrors: number } | null = null;
  const problems: string[] = [];
  // The log lines of the server: the coordinator writes "render started" (with the dashboard) and
  // "render done" (or "render failed") around each render, and "a widget failed" for each error
  // tile. The stream is synchronous, so the times are exact.
  const logDestination = {
    write: (line: string) => {
      const entry = JSON.parse(line) as { msg?: string; level?: number; dashboardId?: string };
      if (entry.msg === 'render started') current = { start: sharedNow(), dashboardId: entry.dashboardId ?? null, tileErrors: 0 };
      else if (entry.msg === 'a widget failed' && current !== null) current.tileErrors += 1;
      else if ((entry.msg === 'render done' || entry.msg === 'render failed') && current !== null) {
        const render: RenderReport = { start: current.start, end: sharedNow(), dashboardId: current.dashboardId, failed: entry.msg === 'render failed', tileErrors: current.tileErrors };
        renders.push(render);
        current = null;
        send({ type: 'render', render }).catch(() => undefined);
      }
      if ((entry.level ?? 0) >= 40) problems.push(entry.msg ?? '(no message)');
    },
  };
  // No image of the benchmark dashboard: the image cache gets a port that refuses each image, so
  // it never loads a rasterizer of its own (the direct mode serves no image too).
  const imageRasterize: SyncRasterize = () => {
    throw new Error('the benchmark serves no image');
  };
  const instance = await createServer({
    config: { port: 0, bindHost: '127.0.0.1', allowedHosts: ['127.0.0.1', 'localhost'], dataDir, profile: 'file', simulateHatE: false, environment: 'development' },
    clock: createHostClock({ timeSync: createDevelopmentTimeSync() }),
    rasterize: loaded.rasterize,
    imageRasterize,
    seed: (store) => store.dashboards.put(benchmark),
    logDestination,
    // The poller of the parent sends about 15 requests each second, more than the limit of the
    // API (60 in one minute): this server is only on 127.0.0.1, with a temporary data folder.
    rateLimiter: { take: () => ({ allowed: true }) },
  });
  const stopped = new Promise<void>((resolve) => process.once('message', () => resolve()));
  await instance.start();
  const address = instance.address();
  await send({ type: 'listening', port: address?.port, benchmarkId: benchmark.id, change: { name: welcome.name, canvas: welcome.canvas, widgets: welcome.widgets } });
  await stopped;
  await instance.stop();
  await rm(dataDir, { recursive: true, force: true });
  await send({ type: 'result', mode: 'server', rasterizer: name, loadMs: loaded.loadMs, initMs: loaded.initMs, renders, problems, memory: memory() });
}

const { values } = parseArgs({ options: { mode: { type: 'string' }, rasterizer: { type: 'string' }, dashboard: { type: 'string' }, warm: { type: 'string', default: '3' } } });
const name = values.rasterizer ?? '';
if (!isRasterizerName(name) || values.dashboard === undefined || (values.mode !== 'direct' && values.mode !== 'server')) {
  process.stderr.write('usage: node dist/bench/child.js --mode direct|server --rasterizer resvg-js|resvg-wasm|sharp --dashboard <file> [--warm <n>]\n');
  process.exitCode = 2;
} else {
  try {
    if (values.mode === 'direct') await direct(name, values.dashboard, Number(values.warm));
    else await server(name, values.dashboard);
  } catch (error) {
    process.exitCode = 1;
    await send({ type: 'error', message: error instanceof Error ? (error.stack ?? error.message) : String(error) }).catch(() => undefined);
  }
  process.disconnect?.();
}
