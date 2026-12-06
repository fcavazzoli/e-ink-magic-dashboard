import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { spawnHelperRunner } from './runner.js';

// The real runner with fake helpers: small Node scripts started by the Node binary of the test
// (no Python, no hardware). The time limits are short, because a real process must be stopped.

let folder: string;
beforeEach(async () => {
  folder = await nodeFs.mkdtemp(join(tmpdir(), 'hat-e-runner-'));
});
afterEach(async () => {
  await nodeFs.rm(folder, { recursive: true, force: true });
});

const fakeHelper = async (source: string) => {
  const path = join(folder, 'fake-helper.mjs');
  await nodeFs.writeFile(path, source);
  return spawnHelperRunner({ command: process.execPath, commandArgs: [path], env: { PATH: '/usr/bin:/bin' } });
};

const limits = { timeoutMs: 10_000, killGraceMs: 1_000 };

describe('spawnHelperRunner', () => {
  it('writes the input to standard input and gives the exit code and standard error', async () => {
    const run = await fakeHelper(`
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      const input = Buffer.concat(chunks);
      process.stderr.write(\`args=\${process.argv.slice(2).join(' ')} bytes=\${input.length} first=\${input[0]}\`);
      process.exitCode = 6;
    `);
    const result = await run({ args: ['present', '--timeout', '120'], input: new Uint8Array(192_000).fill(0x23), ...limits });
    expect(result).toEqual({ exitCode: 6, signal: null, timedOut: false, stderr: 'args=present --timeout 120 bytes=192000 first=35' });
  });

  it('gives the helper only the fixed environment, not the environment of the server', async () => {
    const run = await fakeHelper(`process.stderr.write(JSON.stringify(process.env));`);
    const env = JSON.parse((await run({ args: [], ...limits })).stderr) as Record<string, string>;
    expect(env['PATH']).toBe('/usr/bin:/bin');
    expect(env['HOME']).toBeUndefined();
  });

  it('a helper that hangs: SIGTERM at the timeout; a helper that cuts PWR on SIGTERM ends with its own code', async () => {
    const run = await fakeHelper(`
      process.on('SIGTERM', () => { process.stderr.write('cut PWR'); process.exit(9); });
      setInterval(() => {}, 1000);
    `);
    const result = await run({ args: [], timeoutMs: 300, killGraceMs: 5_000 });
    expect(result).toEqual({ exitCode: 9, signal: null, timedOut: true, stderr: 'cut PWR' });
  });

  it('a helper that ignores SIGTERM is killed with SIGKILL after the grace time', async () => {
    const run = await fakeHelper(`
      process.on('SIGTERM', () => {});
      setInterval(() => {}, 1000);
    `);
    const result = await run({ args: [], timeoutMs: 200, killGraceMs: 200 });
    expect(result).toMatchObject({ exitCode: null, signal: 'SIGKILL', timedOut: true });
  });

  it('a helper that exits before it reads the input: no EPIPE error, the exit code is the result', async () => {
    const run = await fakeHelper(`process.exit(2);`);
    const result = await run({ args: [], input: new Uint8Array(4 * 1024 * 1024), ...limits });
    expect(result).toMatchObject({ exitCode: 2, timedOut: false });
  });

  it('runs the helper in the working folder of the options', async () => {
    const path = join(folder, 'fake-helper.mjs');
    await nodeFs.writeFile(path, `process.stderr.write(process.cwd());`);
    const run = spawnHelperRunner({ command: process.execPath, commandArgs: [path], env: {}, cwd: tmpdir() });
    expect(await nodeFs.realpath((await run({ args: [], ...limits })).stderr)).toBe(await nodeFs.realpath(tmpdir()));
  });

  it('keeps only the end of a long standard error', async () => {
    const run = await fakeHelper(`process.stderr.write('x'.repeat(100_000) + 'END');`);
    const result = await run({ args: [], ...limits });
    expect(result.stderr.length).toBeLessThanOrEqual(4096);
    expect(result.stderr.endsWith('END')).toBe(true);
  });

  it('rejects when the interpreter does not exist', async () => {
    const run = spawnHelperRunner({ command: join(folder, 'no-python'), commandArgs: [], env: {} });
    await expect(run({ args: [], ...limits })).rejects.toThrow(/ENOENT/);
  });
});
