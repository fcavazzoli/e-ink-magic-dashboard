import { fork } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { cpus, platform, release, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { createHostClock } from '../clock/host-clock.js';
import { createDevelopmentTimeSync } from '../clock/time-sync.js';
import { PACKAGE_OF, RASTERIZERS, isRasterizerName, type RasterizerName } from './rasterizers.js';
import { ChildFailure, directProblems, failureOf, findRender, serverProblems, serverRunError, type DirectFrames, type ProcPeak, type RenderReport } from './outcome.js';
import { latencyDuring, parseKbFields, sharedNow, swapUsedOf, type Interval, type Sample } from './stats.js';

// The benchmark of card 1.40 (ADR-0003): `node dist/bench/main.js` in `apps/server` (in the
// repository after `pnpm turbo build`, or in the `app/` folder of the armv7 artifact on the Pi,
// with plain `node`). For each rasterizer it starts new processes (`child.js`), so each number is
// cold:
//   1. direct: the time to load the rasterizer, the start-up frame of the benchmark dashboard (with
//      the time of each tile), the frame after a dashboard change (the welcome dashboard), warm
//      frames, and the peak RSS;
//   2. server: the real server with the rasterizer; this process polls `GET /api/health` while the
//      server renders the start-up frame and two dashboard changes (through the API), and gives the
//      latency of the API during the renders.
// On Linux this process also reads `/proc/<pid>/status` (VmHWM, VmSwap) of the child and the swap
// of the system (`/proc/meminfo`) during each child. It writes a JSON file and prints a table.
// It never selects a rasterizer: the thresholds of ADR-0003 are [PROPOSED] and tano decides.

const THRESHOLD_FRAME_MS = 10_000;
const POLL_GAP_MS = 50;
const POLL_TIMEOUT_MS = 30_000;
const SAMPLE_PROC_MS = 100;
/** The longest wait for one render of the server (QEMU emulation is slow). */
const RENDER_TIMEOUT_MS = 15 * 60_000;
/** The time without a render before and after each dashboard change: the baseline of the API latency. */
const IDLE_MS = 3_000;

const usage = `Usage: node dist/bench/main.js [--dashboard <file>] [--out <file.json>] [--rasterizers resvg-js,resvg-wasm,sharp] [--warm <n>] [--smoke]

  --dashboard    The benchmark dashboard. Default: docs/examples/benchmark.json of the repository,
                 or examples/benchmark.json of the artifact.
  --out          The result file. Default: bench-<arch>-<node version>.json in the current folder.
  --rasterizers  The rasterizers to measure, separated by commas. Default: all three.
  --warm         The number of warm frames after the dashboard change. Default: 3.
  --smoke        Marks the result as a smoke run (for example under QEMU): its times are not valid.`;

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const isLinux = platform() === 'linux';

const readText = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

/** The default benchmark dashboard: in the repository, or in the artifact (`app/dist/bench` → `examples/`). */
const defaultDashboard = (): string | undefined =>
  [new URL('../../../../docs/examples/benchmark.json', import.meta.url), new URL('../../../examples/benchmark.json', import.meta.url)]
    .map((url) => fileURLToPath(url))
    .find((file) => existsSync(file));

const hostInfo = () => {
  const cpuinfo = isLinux ? readText('/proc/cpuinfo') : null;
  const line = (key: string) => cpuinfo?.split('\n').find((entry) => entry.startsWith(key))?.split(':').slice(1).join(':').trim() ?? null;
  const meminfo = isLinux ? readText('/proc/meminfo') : null;
  return {
    node: process.version,
    arch: process.arch,
    platform: platform(),
    kernel: release(),
    cpuModel: cpus()[0]?.model ?? null,
    cpuCount: cpus().length,
    // The board on a Raspberry Pi ("Raspberry Pi 2 Model B Rev 1.1").
    board: line('Model'),
    hardware: line('Hardware'),
    // The board revision code: a Pi 2 v1.1 (Cortex-A7, ARMv7) is `a01041` or `a21041`, a v1.2 (Cortex-A53) is `a22042`.
    revision: line('Revision'),
    totalMemBytes: totalmem(),
    swapTotalBytes: meminfo === null ? null : (swapUsedOf(meminfo)?.total ?? null),
  };
};

const sampleProc = (pid: number): { stop: () => ProcPeak } => {
  const peak: ProcPeak = { vmHwmBytes: null, vmSwapMaxBytes: null, systemSwapUsedBeforeBytes: null, systemSwapUsedMaxBytes: null };
  if (!isLinux) return { stop: () => peak };
  const read = () => {
    const status = readText(`/proc/${pid}/status`);
    if (status !== null) {
      const fields = parseKbFields(status);
      const hwm = fields.get('VmHWM');
      const swap = fields.get('VmSwap');
      if (hwm !== undefined) peak.vmHwmBytes = Math.max(peak.vmHwmBytes ?? 0, hwm);
      if (swap !== undefined) peak.vmSwapMaxBytes = Math.max(peak.vmSwapMaxBytes ?? 0, swap);
    }
    const meminfo = readText('/proc/meminfo');
    const swap = meminfo === null ? null : swapUsedOf(meminfo);
    if (swap !== null) {
      peak.systemSwapUsedBeforeBytes ??= swap.used;
      peak.systemSwapUsedMaxBytes = Math.max(peak.systemSwapUsedMaxBytes ?? 0, swap.used);
    }
  };
  read();
  const timer = setInterval(read, SAMPLE_PROC_MS);
  return {
    stop: () => {
      clearInterval(timer);
      read();
      return peak;
    },
  };
};

type ChildMessage = { type: string; [key: string]: unknown };

/**
 * Starts a child process of the benchmark. `onMessage` receives each message that is not the
 * result; `done` resolves with the `result` message, or rejects with a `ChildFailure` when the
 * child ends without one.
 */
const runChild = (args: string[], onMessage: (message: ChildMessage) => void = () => undefined) => {
  const child = fork(new URL('./child.js', import.meta.url), args, { execArgv: [], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const proc = sampleProc(child.pid ?? 0);
  const done = new Promise<{ result: ChildMessage; proc: ProcPeak }>((resolveDone, rejectDone) => {
    let result: ChildMessage | undefined;
    let error: string | undefined;
    child.on('message', (raw) => {
      const message = raw as ChildMessage;
      if (message.type === 'result') result = message;
      else if (message.type === 'error') error = String(message['message']);
      else onMessage(message);
    });
    child.on('error', (cause) => {
      error ??= cause.message;
    });
    child.on('exit', (code, signal) => {
      const peak = proc.stop();
      if (result !== undefined) resolveDone({ result, proc: peak });
      else rejectDone(new ChildFailure(`child ${args.join(' ')} ended with code ${String(code)} and signal ${String(signal)}${error === undefined ? '' : `: ${error}`}`, code, signal, peak));
    });
  });
  return { child, done };
};

/** Polls `GET /api/health` one request after the other until `stop()`. */
const poll = (base: string) => {
  const samples: Sample[] = [];
  let active = true;
  const loop = (async () => {
    while (active) {
      const start = sharedNow();
      const status = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(POLL_TIMEOUT_MS) })
        .then(async (response) => {
          await response.arrayBuffer();
          return response.status;
        })
        .catch(() => null);
      samples.push({ start, end: sharedNow(), status });
      await sleep(POLL_GAP_MS);
    }
  })();
  return {
    samples,
    stop: async () => {
      active = false;
      await loop;
    },
  };
};

const waitFor = async (condition: () => boolean, what: string, ended: () => boolean): Promise<void> => {
  const deadline = performance.now() + RENDER_TIMEOUT_MS;
  while (!condition()) {
    if (ended()) throw new Error(`the server process ended before: ${what}`);
    if (performance.now() > deadline) throw new Error(`timeout: ${what}`);
    await sleep(50);
  }
};

const api = async (base: string, method: 'POST', path: string, body: unknown): Promise<unknown> => {
  const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
  const json: unknown = await response.json();
  if (!response.ok) throw new Error(`${method} ${path} gave ${response.status}: ${JSON.stringify(json)}`);
  return json;
};

type Label = 'startup' | 'change' | 'change back' | 'other';

/** The server run: the start-up render, a change to the welcome dashboard, a change back. */
const serverRun = async (name: RasterizerName, dashboard: string) => {
  const renders: RenderReport[] = [];
  let listening: ChildMessage | undefined;
  const { child, done } = runChild(['--mode', 'server', '--rasterizer', name, '--dashboard', dashboard], (message) => {
    if (message.type === 'listening') listening = message;
    if (message.type === 'render') renders.push(message['render'] as RenderReport);
  });
  let ended = false;
  const markEnded = () => {
    ended = true;
  };
  done.then(markEnded, markEnded);
  const isEnded = () => ended;
  let poller: ReturnType<typeof poll> | undefined;
  // The index in `renders` of each measured render. Each one is the first render of its dashboard
  // after the API call (the IPC channel keeps the order of the messages): an extra render (a new
  // snapshot, for example) is "other".
  const measured = new Map<number, Label>();
  const waitForRender = async (label: Label, dashboardId: string, from: number) => {
    await waitFor(() => findRender(renders, dashboardId, from) >= 0, `the ${label} render of the dashboard ${dashboardId}`, isEnded);
    measured.set(findRender(renders, dashboardId, from), label);
  };
  try {
    await waitFor(() => listening !== undefined, 'the server listens', isEnded);
    const base = `http://127.0.0.1:${String(listening?.['port'])}`;
    const benchmarkId = String(listening?.['benchmarkId']);
    poller = poll(base);
    await waitForRender('startup', benchmarkId, 0);
    await sleep(IDLE_MS);
    const beforeChange = renders.length;
    const created = (await api(base, 'POST', '/api/dashboards', listening?.['change'])) as { id: string };
    await api(base, 'POST', `/api/dashboards/${encodeURIComponent(created.id)}/activate`, {});
    await waitForRender('change', created.id, beforeChange);
    await sleep(IDLE_MS);
    const beforeChangeBack = renders.length;
    await api(base, 'POST', `/api/dashboards/${encodeURIComponent(benchmarkId)}/activate`, {});
    await waitForRender('change back', benchmarkId, beforeChangeBack);
    await sleep(IDLE_MS);
    await poller.stop();
    child.send({ type: 'stop' });
  } catch (error) {
    await poller?.stop();
    const endedBeforeKill = ended;
    if (!endedBeforeKill) child.kill('SIGTERM');
    throw serverRunError(error, endedBeforeKill, await done.then(() => undefined, (failure: unknown) => failure));
  }
  const { result, proc } = await done;
  const samples = poller?.samples ?? [];
  const overlapping = (render: Interval) => samples.filter((sample) => sample.start < render.end && render.start < sample.end);
  return {
    loadMs: result['loadMs'],
    initMs: result['initMs'],
    // Each render with its label. The first render can end before the server listens: `samples`
    // says how many requests overlap it, and `longestRequestMs` is the longest wait of the API in
    // it (the synchronous rasterizers give few samples).
    renders: renders.map((render, index) => {
      const latencies = overlapping(render).map((sample) => sample.end - sample.start);
      return {
        label: measured.get(index) ?? 'other',
        dashboardId: render.dashboardId,
        ms: render.end - render.start,
        failed: render.failed,
        tileErrors: render.tileErrors,
        samples: latencies.length,
        longestRequestMs: latencies.length === 0 ? null : Math.max(...latencies),
      };
    }),
    invalid: serverProblems(renders),
    problems: result['problems'],
    apiLatencyMs: latencyDuring(samples, renders),
    memory: result['memory'],
    proc,
  };
};

const mib = (bytes: unknown): string => (typeof bytes === 'number' ? `${(bytes / 1024 / 1024).toFixed(0)} MiB` : 'n/a');
const ms = (value: unknown): string => (typeof value === 'number' ? `${value.toFixed(0)} ms` : 'n/a');

const swapGrowth = (proc: ProcPeak): number | null =>
  proc.systemSwapUsedMaxBytes === null || proc.systemSwapUsedBeforeBytes === null ? null : proc.systemSwapUsedMaxBytes - proc.systemSwapUsedBeforeBytes;

async function main(): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        dashboard: { type: 'string' },
        out: { type: 'string' },
        rasterizers: { type: 'string', default: RASTERIZERS.join(',') },
        warm: { type: 'string', default: '3' },
        smoke: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n\n${usage}\n`);
    return 2;
  }
  if (values.help) {
    process.stdout.write(`${usage}\n`);
    return 0;
  }
  const names = values.rasterizers.split(',').map((name) => name.trim());
  const unknown = names.filter((name) => !isRasterizerName(name));
  const warm = Number(values.warm);
  const dashboard = values.dashboard === undefined ? defaultDashboard() : resolve(values.dashboard);
  if (unknown.length > 0 || !Number.isInteger(warm) || warm < 0 || dashboard === undefined) {
    process.stderr.write(`${unknown.length > 0 ? `Unknown rasterizer: ${unknown.join(', ')}` : dashboard === undefined ? 'No benchmark dashboard: give --dashboard' : '--warm must be an integer of 0 or more'}\n\n${usage}\n`);
    return 2;
  }

  const host = hostInfo();
  const runs: Record<string, { package: string; direct: Record<string, unknown>; server: Record<string, unknown> }> = {};
  let failures = 0;
  // A rasterizer that fails (for example `SIGILL` of a native module on the CPU of the Pi) does not
  // stop the other ones: its failure goes into the result.
  for (const name of names as RasterizerName[]) {
    process.stderr.write(`bench: ${name}: direct render (new process)\n`);
    let direct: Record<string, unknown>;
    try {
      const run = await runChild(['--mode', 'direct', '--rasterizer', name, '--dashboard', dashboard, '--warm', String(warm)]).done;
      const invalid = directProblems(run.result as unknown as DirectFrames);
      direct = { ...run.result, invalid, proc: run.proc };
      if (invalid.length > 0) {
        failures += 1;
        process.stderr.write(`bench: ${name}: direct run NOT VALID: ${invalid.join('; ')}\n`);
      }
    } catch (error) {
      failures += 1;
      direct = failureOf(error);
      process.stderr.write(`bench: ${name}: direct run failed: ${String(direct['message'])}\n`);
    }
    process.stderr.write(`bench: ${name}: server and API latency (new process)\n`);
    let server: Record<string, unknown>;
    try {
      const run = await serverRun(name, dashboard);
      server = run;
      if (run.invalid.length > 0) {
        failures += 1;
        process.stderr.write(`bench: ${name}: server run NOT VALID: ${run.invalid.join('; ')}\n`);
      }
    } catch (error) {
      failures += 1;
      server = failureOf(error);
      process.stderr.write(`bench: ${name}: server run failed: ${String(server['message'])}\n`);
    }
    runs[name] = { package: PACKAGE_OF[name], direct, server };
  }

  const clock = createHostClock({ timeSync: createDevelopmentTimeSync() });
  const result = {
    card: '1.40',
    smoke: values.smoke,
    validity: values.smoke ? 'SMOKE ONLY: not valid results (for example QEMU emulation or a development computer)' : 'measured on this host',
    recordedAt: clock.wallNow().toISOString(),
    host,
    dashboard,
    thresholds: { frameMs: THRESHOLD_FRAME_MS, swap: 'none', status: '[PROPOSED] ADR-0003' },
    runs,
  };
  const out = resolve(values.out ?? `bench-${host.arch}-${host.node}.json`);
  await writeFile(out, `${JSON.stringify(result, null, 2)}\n`);

  type DirectRun = { startup: { frameMs: number; tiles: { totalMs: number }[] }; change: { frameMs: number }; warmFrameMs: number[]; memory: { maxRssBytes: number }; proc: ProcPeak; loadMs: number; initMs: number; firstFrameSinceProcessStartMs: number };
  type ServerRun = Awaited<ReturnType<typeof serverRun>>;
  const failedCell = (run: Record<string, unknown>) =>
    run['failed'] === true
      ? `FAILED (${run['signal'] !== null ? String(run['signal']) : run['exitCode'] !== null ? `code ${String(run['exitCode'])}` : 'see the file'})`
      : 'NOT VALID (error tiles)';
  const rows = names.map((name) => {
    const run = runs[name] as (typeof runs)[string];
    const directFailed = run.direct['failed'] === true;
    const serverFailed = run.server['failed'] === true;
    // A failed run has no numbers; the numbers of a run with error tiles or a failed render are not valid.
    const isInvalid = (part: Record<string, unknown>) => part['failed'] === true || ((part['invalid'] as unknown[] | undefined) ?? []).length > 0;
    const direct = run.direct as unknown as DirectRun;
    const server = run.server as unknown as ServerRun;
    const warmSorted = directFailed ? [] : [...direct.warmFrameMs].sort((a, b) => a - b);
    const swaps = [directFailed ? null : swapGrowth(direct.proc), serverFailed ? null : swapGrowth(server.proc)];
    const vmSwap = [directFailed ? 0 : (direct.proc.vmSwapMaxBytes ?? 0), serverFailed ? 0 : (server.proc.vmSwapMaxBytes ?? 0)];
    const anySwap = swaps.every((swap) => swap === null) ? 'n/a' : swaps.some((swap) => (swap ?? 0) > 0) || vmSwap.some((bytes) => bytes > 0) ? 'yes' : 'no';
    const directCells = isInvalid(run.direct)
      ? Array<string>(7).fill(failedCell(run.direct))
      : [
          ms(direct.loadMs + direct.initMs),
          ms(direct.startup.frameMs),
          ms(Math.max(0, ...direct.startup.tiles.map((tile) => tile.totalMs))),
          ms(direct.firstFrameSinceProcessStartMs),
          ms(direct.change.frameMs),
          ms(warmSorted[Math.floor(warmSorted.length / 2)]),
          mib(direct.memory.maxRssBytes),
        ];
    const during = isInvalid(run.server) ? undefined : server.apiLatencyMs.duringRender;
    const serverCells =
      during === undefined
        ? [failedCell(run.server), failedCell(run.server)]
        : [mib((server.memory as { maxRssBytes: number }).maxRssBytes), `${ms(during.p50)} / ${ms(during.p95)} / ${ms(during.max)} (n=${during.count}, failed=${during.failures})`];
    return [name, ...directCells, serverCells[0] as string, anySwap, serverCells[1] as string];
  });
  const header = ['rasterizer', 'load+init', 'cold frame', 'max tile', 'process→frame', 'change frame', 'warm frame', 'peak RSS', 'server RSS', 'swap', 'API p50/p95/max in render'];
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => (row[column] as string).length)));
  const line = (cells: readonly string[]) => cells.map((cell, column) => cell.padEnd(widths[column] as number)).join('  ');
  process.stdout.write(
    [
      values.smoke ? '*** SMOKE RUN: these times are NOT valid benchmark results ***' : '',
      `Node ${host.node}, ${host.platform}/${host.arch}, ${host.board ?? host.cpuModel ?? 'unknown CPU'}${host.revision === null ? '' : ` rev ${host.revision}`} (${host.cpuCount} CPUs), RAM ${mib(host.totalMemBytes)}, swap ${mib(host.swapTotalBytes)}`,
      line(header),
      ...rows.map(line),
      `Thresholds [PROPOSED, ADR-0003]: < ${THRESHOLD_FRAME_MS / 1000} s per full frame and no swap. The benchmark does not select a rasterizer.`,
      ...(failures > 0 ? [`${failures} run(s) FAILED or NOT VALID: see "failed", "message" and "invalid" in the result file.`] : []),
      `Result: ${out}`,
      '',
    ]
      .filter((entry, index) => index !== 0 || entry !== '')
      .join('\n'),
  );
  return failures > 0 ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(`bench: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
}
