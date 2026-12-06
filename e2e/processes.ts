import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

// Starts and stops the processes of the E2E tests: the built server (`apps/server/dist/main.js`,
// the entry of the Pi) and the Vite dev server of the editor. `pnpm e2e` builds them first. A test
// that must move the time of the server (card 1.34) uses `startFakeClockServer` of
// `fake-clock-server.ts`: the server in the test process with a fake clock.

export const repoRoot = join(import.meta.dirname, '..');

/** A free TCP port on 127.0.0.1. */
export async function freePort(): Promise<number> {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  probe.close();
  await once(probe, 'close');
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

export type Running = { readonly output: () => string; stop(): Promise<void> };

const startProcess = (command: string, args: string[], options: { cwd: string; env: Record<string, string> }): { child: ChildProcess; output: () => string } => {
  const env: Record<string, string | undefined> = { ...process.env, ...options.env };
  delete env['MAGICDASHBOARD_CONFIG'];
  const child = spawn(command, args, { cwd: options.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const chunks: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()));
  return { child, output: () => chunks.join('') };
};

/** Polls `url` until it answers 200: the process is ready. */
async function waitForOk(url: string, child: ChildProcess, output: () => string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`the process ended (${child.exitCode}):\n${output()}`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await wait(100);
  }
  throw new Error(`${url} did not answer:\n${output()}`);
}

const stopper = (child: ChildProcess) => async () => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  await exited;
};

/**
 * The built server with the file profile on `port` (development environment, no seed).
 * `simulateHatE`: the 180 s refresh policy of the HAT (E) (card 1.32).
 */
export async function startServer(options: { dataDir: string; port: number; simulateHatE?: boolean }): Promise<Running> {
  const { child, output } = startProcess(process.execPath, [join(repoRoot, 'apps/server/dist/main.js')], {
    cwd: repoRoot,
    env: {
      MAGICDASHBOARD_DATA_DIR: options.dataDir,
      MAGICDASHBOARD_PORT: String(options.port),
      MAGICDASHBOARD_SIMULATE_HAT_E: String(options.simulateHatE ?? false),
      NODE_ENV: 'development',
    },
  });
  await waitForOk(`http://127.0.0.1:${options.port}/api/health`, child, output);
  return { output, stop: stopper(child) };
}

/** The Vite dev server of the editor on `port`, with `/api` forwarded to the server on `apiPort`. */
export async function startViteDev(options: { port: number; apiPort: number }): Promise<Running> {
  const editorDir = join(repoRoot, 'apps/editor');
  const { child, output } = startProcess(process.execPath, [join(editorDir, 'node_modules/vite/bin/vite.js')], {
    cwd: editorDir,
    env: { MAGICDASHBOARD_EDITOR_PORT: String(options.port), MAGICDASHBOARD_API_URL: `http://127.0.0.1:${options.apiPort}` },
  });
  await waitForOk(`http://localhost:${options.port}/`, child, output);
  return { output, stop: stopper(child) };
}
