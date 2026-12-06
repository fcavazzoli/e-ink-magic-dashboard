import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The acceptance of card 1.13 with the real entry: two processes of `node scripts/render.ts`
// (the command of `pnpm render`) with the example dashboard and the same --now.

const run = promisify(execFile);
const entry = path.join(import.meta.dirname, 'render.ts');
const example = path.join(import.meta.dirname, 'examples', 'price.json');

let dir: string;
let other: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'render-'));
  other = mkdtempSync(path.join(tmpdir(), 'render-other-'));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(other, { recursive: true, force: true });
});

/**
 * Runs the entry in `dir`. The environment has an INIT_CWD of an earlier pnpm process (as in
 * a shell or a task that pnpm started), which the entry must ignore.
 */
const render = async (out: string, ...extra: string[]) =>
  run(process.execPath, [entry, example, '--now', '2026-12-04T12:00:00Z', '--out', out, ...extra], {
    cwd: dir,
    env: { ...process.env, INIT_CWD: other, npm_lifecycle_event: undefined },
  });

/** Width and height from the IHDR chunk of a PNG. */
const pngSize = (bytes: Buffer) => ({ signature: bytes.subarray(0, 8).toString('hex'), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });

describe('pnpm render <dashboard.json> --now <iso>', () => {
  it('makes an 800×480 PNG, and two runs give the same bytes', async () => {
    await render('first.png');
    await render('second.png');
    const first = readFileSync(path.join(dir, 'first.png'));
    const second = readFileSync(path.join(dir, 'second.png'));

    expect(pngSize(first)).toEqual({ signature: '89504e470d0a1a0a', width: 800, height: 480 });
    expect(second.equals(first)).toBe(true);
  }, 60_000);

  it('resolves the paths of the user from INIT_CWD only when the pnpm `render` script runs it', async () => {
    await run(process.execPath, [entry, example, '--now', '2026-12-04T12:00:00Z', '--out', 'from-pnpm.png'], {
      cwd: other,
      env: { ...process.env, INIT_CWD: dir, npm_lifecycle_event: 'render' },
    });
    expect(pngSize(readFileSync(path.join(dir, 'from-pnpm.png'))).width).toBe(800);

    // Run directly with an inherited INIT_CWD: the path is resolved from the process folder.
    await render('inherited.png');
    expect(pngSize(readFileSync(path.join(dir, 'inherited.png'))).width).toBe(800);
    expect(() => readFileSync(path.join(other, 'inherited.png'))).toThrow();
  }, 60_000);

  it('writes the 800×480 HAT (E) preview for --profile hat-e, and an unknown profile writes nothing', async () => {
    await render('hat-e.png', '--profile', 'hat-e');
    expect(pngSize(readFileSync(path.join(dir, 'hat-e.png')))).toEqual({ signature: '89504e470d0a1a0a', width: 800, height: 480 });
    await expect(render('lcd.png', '--profile', 'lcd')).rejects.toMatchObject({ code: 2, stderr: expect.stringContaining('Unknown profile "lcd"') });
    expect(() => readFileSync(path.join(dir, 'lcd.png'))).toThrow();
  }, 60_000);
});
