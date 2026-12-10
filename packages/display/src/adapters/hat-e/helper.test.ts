import { spawn, spawnSync } from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createHatEAdapter, HAT_E_FRAME_BYTES, HAT_E_HELPER_PATH, HatEHelperError } from './index.js';
import { spawnHelperRunner } from './runner.js';

// The real Python helper with the real vendored driver files (python/waveshare_epd/), on fake
// hardware: `__fixtures__/fake_hardware.py` puts fake spidev, gpiozero and PIL modules in place
// and records the SPI bytes (with the DC level), the pins and SPI open/close (card 3.2,
// ADR-0018, row "HAT (E) helper test"). It needs `python3` (3.9 or later) on the PATH; without
// it, these tests are skipped (the name of the block says so).

const harness = fileURLToPath(new URL('./__fixtures__/fake_hardware.py', import.meta.url));
// The absolute path of the interpreter (the runs use a fixed PATH, so `python3` alone could be a
// different interpreter there).
const probe = spawnSync('python3', ['-c', 'import sys; print("%d.%d %s" % (sys.version_info[0], sys.version_info[1], sys.executable)); sys.exit(0 if sys.version_info >= (3, 9) else 1)'], { encoding: 'utf8' });
const [pythonVersion = '', ...pathParts] = probe.status === 0 ? probe.stdout.trim().split(' ') : [];
const python = pathParts.join(' ');
const hasPython = probe.status === 0 && python.startsWith('/');
const blockName = hasPython ? `HAT (E) helper on fake hardware (python3 ${pythonVersion}, ${python})` : 'HAT (E) helper on fake hardware: SKIPPED, python3 >= 3.9 is not on the PATH';

const PWR = '18';
type Event = { command?: number; data?: string; pin?: number; value?: number; spi?: string };
type Trace = { events: Event[]; pins: Record<string, number>; spiOpen: boolean };
type Scenario = { busy?: 'normal' | 'stuck-low-after-refresh' | 'never-low-after-refresh' | 'stuck-low-at-init'; fail?: 'sleep-command' | 'transfer' | 'spi-close' | 'pwr-off' | 'no-spidev'; slowLoad?: number };

let folder: string;
beforeEach(async () => {
  folder = await nodeFs.mkdtemp(join(tmpdir(), 'hat-e-helper-'));
});
afterEach(async () => {
  await nodeFs.rm(folder, { recursive: true, force: true });
});

const files = async (scenario: Scenario) => {
  const scenarioPath = join(folder, 'scenario.json');
  const tracePath = join(folder, 'trace.json');
  await nodeFs.writeFile(scenarioPath, JSON.stringify(scenario));
  return { scenarioPath, tracePath, harnessArgs: ['-I', '-B', harness, scenarioPath, tracePath, HAT_E_HELPER_PATH] };
};

const readTrace = async (path: string) => JSON.parse(await nodeFs.readFile(path, 'utf8')) as Trace;

const runHelper = async (scenario: Scenario, args: string[], input?: Uint8Array) => {
  const { tracePath, harnessArgs } = await files(scenario);
  const result = spawnSync(python, [...harnessArgs, ...args], { input: input ?? new Uint8Array(0), env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8' });
  return { code: result.status, stderr: result.stderr, trace: await readTrace(tracePath) };
};

/** A frame with all six panel codes in many positions, so a changed or moved byte shows. */
const testFrame = () => {
  const codes = [0, 1, 2, 3, 5, 6];
  const bytes = new Uint8Array(HAT_E_FRAME_BYTES);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (codes[i % 6]! << 4) | codes[(i * 7 + 3) % 6]!;
  return bytes;
};

const commands = (trace: Trace) => trace.events.flatMap((event) => (event.command === undefined ? [] : [event.command]));
/** The data bytes (hex) that follow the n-th occurrence of `command`. */
const dataAfter = (trace: Trace, command: number, occurrence = 0) => {
  let seen = -1;
  for (let i = 0; i < trace.events.length; i++) {
    if (trace.events[i]?.command !== command) continue;
    seen += 1;
    if (seen !== occurrence) continue;
    return trace.events.slice(i + 1).find((event) => event.command !== undefined || event.data !== undefined)?.data ?? '';
  }
  return undefined;
};

// The commands of the official driver (epd7in3e.py): init, then display (0x10 + data), then
// TurnOnDisplay (0x04, 0x12, 0x02), then sleep (0x07 0xA5).
const INIT = [0xaa, 0x01, 0x00, 0x03, 0x05, 0x06, 0x08, 0x30, 0x50, 0x60, 0x61, 0x84, 0xe3, 0x04];
const DRIVER_SEQUENCE = [...INIT, 0x10, 0x04, 0x12, 0x02, 0x07];

const expectPanelOff = (trace: Trace) => {
  expect(trace.pins[PWR]).toBe(0);
  expect(trace.spiOpen).toBe(false);
};

describe.skipIf(!hasPython)(blockName, () => {
  it('sends the driver sequence, and the data after 0x10 is exactly the input buffer; then sleep and PWR cut', async () => {
    const frame = testFrame();
    const { code, trace } = await runHelper({ busy: 'normal' }, ['present', '--timeout', '5'], frame);
    expect(code).toBe(0);
    expect(commands(trace)).toEqual(DRIVER_SEQUENCE);
    expect(dataAfter(trace, 0x10)).toBe(Buffer.from(frame).toString('hex'));
    expect(dataAfter(trace, 0x30)).toBe('03'); // the driver default refresh mode
    expect(dataAfter(trace, 0x12)).toBe('00');
    expect(dataAfter(trace, 0x07)).toBe('a5');
    expect(trace.events.find((event) => event.spi === 'open')).toEqual({ spi: 'open', bus: 0, device: 0 });
    // PWR goes high before the panel is used and low at the end.
    const pwr = trace.events.filter((event) => event.pin === 18).map((event) => event.value);
    expect(pwr.slice(-2)).toEqual([1, 0]);
    expectPanelOff(trace);
  });

  it('--fast changes only the byte of register 0x30 (0x07 instead of 0x03)', async () => {
    const frame = testFrame();
    const normal = await runHelper({}, ['present', '--timeout', '5'], frame);
    const fast = await runHelper({}, ['present', '--timeout', '5', '--fast'], frame);
    expect(fast.code).toBe(0);
    expect(dataAfter(fast.trace, 0x30)).toBe('07');
    const differences = normal.trace.events.flatMap((event, i) => (JSON.stringify(event) === JSON.stringify(fast.trace.events[i]) ? [] : [{ normal: event, fast: fast.trace.events[i] }]));
    expect(differences).toEqual([{ normal: { data: '03' }, fast: { data: '07' } }]);
  });

  it('BUSY stuck low after the refresh: timeout (exit 6), no power-off command, but deep sleep and PWR cut', async () => {
    const { code, stderr, trace } = await runHelper({ busy: 'stuck-low-after-refresh' }, ['present', '--timeout', '0.5'], testFrame());
    expect(code).toBe(6);
    expect(stderr).toMatch(/timeout/);
    expect(commands(trace)).toEqual([...INIT, 0x10, 0x04, 0x12, 0x07]);
    expectPanelOff(trace);
  });

  it('BUSY stuck low after the reset: timeout during the init, PWR cut', async () => {
    const { code, trace } = await runHelper({ busy: 'stuck-low-at-init' }, ['present', '--timeout', '0.5'], testFrame());
    expect(code).toBe(6);
    expect(commands(trace)).not.toContain(0x10);
    expectPanelOff(trace);
  });

  it('BUSY never goes low after 0x12: exit 7, not a success; the level polling does not lose the end of a real refresh', async () => {
    const { code, stderr, trace } = await runHelper({ busy: 'never-low-after-refresh' }, ['present', '--timeout', '5'], testFrame());
    expect(code).toBe(7);
    expect(stderr).toMatch(/BUSY did not go low/);
    expect(commands(trace)).toEqual([...INIT, 0x10, 0x04, 0x12, 0x07]);
    expectPanelOff(trace);
  });

  it('a wrong input length (one byte less or more) exits with 3 and touches no pin and no SPI', async () => {
    for (const length of [HAT_E_FRAME_BYTES - 1, HAT_E_FRAME_BYTES + 1, 0]) {
      const { code, trace } = await runHelper({}, ['present'], new Uint8Array(length));
      expect(code).toBe(3);
      expect(trace.events).toEqual([]);
    }
  });

  it('the sleep command fails: PWR is still cut, and the shown frame is still a success', async () => {
    const { code, stderr, trace } = await runHelper({ fail: 'sleep-command' }, ['present', '--timeout', '5'], testFrame());
    expect(stderr).toMatch(/sleep command failed/);
    expect(code).toBe(0);
    expectPanelOff(trace);
  });

  it('an SPI error during the transfer: exit 8, PWR cut', async () => {
    const { code, trace } = await runHelper({ fail: 'transfer' }, ['present', '--timeout', '5'], testFrame());
    expect(code).toBe(8);
    expect(commands(trace)).not.toContain(0x12);
    expect(trace.pins[PWR]).toBe(0);
  });

  it('module_exit fails at the SPI close: the helper sets the PWR pin low directly', async () => {
    const { code, trace } = await runHelper({ fail: 'spi-close' }, ['present', '--timeout', '5'], testFrame());
    expect(code).toBe(0);
    expect(trace.pins[PWR]).toBe(0);
  });

  it('PWR cannot be set low: exit 10', async () => {
    const { code, stderr } = await runHelper({ fail: 'pwr-off' }, ['present', '--timeout', '5'], testFrame());
    expect(stderr).toMatch(/PWR pin could not be set low/);
    expect(code).toBe(10);
  });

  it('the driver cannot load (no spidev): exit 4, no pin touched', async () => {
    const { code, trace } = await runHelper({ fail: 'no-spidev' }, ['present', '--timeout', '5'], testFrame());
    expect(code).toBe(4);
    expect(trace.events).toEqual([]);
  });

  // ADR-0031 [PROPOSED]: one window with command 0x83. NOT TESTED ON THE PANEL: these tests
  // check the bytes on the wire against the sequence of the research (option A, section 3.1).
  it('present-window: border floating, the window (inclusive end), only the window bytes, the partial flag, window off, sleep and PWR cut', async () => {
    const window = Uint8Array.from({ length: (12 * 3) / 2 }, (_, i) => (i * 37) & 0xff);
    const { code, trace } = await runHelper({}, ['present-window', '--window', '260,7,12,3', '--timeout', '5'], window);
    expect(code).toBe(0);
    expect(commands(trace)).toEqual([...INIT, 0x50, 0x83, 0x10, 0x04, 0x12, 0x02, 0x83, 0x07]);
    // 0x50: the driver value in the init, then 0xFF (border floating) for the window.
    expect(dataAfter(trace, 0x50, 1)).toBe('ff');
    // x 260..271 (0x0104..0x010F), y 7..9, enable.
    expect(dataAfter(trace, 0x83, 0)).toBe('0104010f0007000901');
    expect(dataAfter(trace, 0x10)).toBe(Buffer.from(window).toString('hex'));
    expect(dataAfter(trace, 0x12)).toBe('01');
    expect(dataAfter(trace, 0x02)).toBe('00');
    expect(dataAfter(trace, 0x83, 1)).toBe('000000000000000000');
    expectPanelOff(trace);
  });

  it('present-window --fast writes 0x07 to register 0x30', async () => {
    const { code, trace } = await runHelper({}, ['present-window', '--window', '0,0,4,1', '--fast', '--timeout', '5'], new Uint8Array(2));
    expect(code).toBe(0);
    expect(dataAfter(trace, 0x30)).toBe('07');
  });

  it('present-window refuses a window that is not aligned or not on the panel (exit 2), and a wrong input length (exit 3), with no pin touched', async () => {
    for (const window of ['2,0,4,1', '0,0,6,1', '796,0,8,1', '0,479,4,2', '0,0,0,1', 'a,b,c,d']) {
      const { code, trace } = await runHelper({}, ['present-window', '--window', window], new Uint8Array(2));
      expect(code).toBe(2);
      expect(trace.events).toEqual([]);
    }
    for (const length of [1, 3]) {
      const { code, trace } = await runHelper({}, ['present-window', '--window', '0,0,4,1'], new Uint8Array(length));
      expect(code).toBe(3);
      expect(trace.events).toEqual([]);
    }
  });

  it('present-window: BUSY never goes low after 0x12 gives exit 7 and still cuts PWR', async () => {
    const { code, trace } = await runHelper({ busy: 'never-low-after-refresh' }, ['present-window', '--window', '0,0,4,1', '--timeout', '5'], new Uint8Array(2));
    expect(code).toBe(7);
    expectPanelOff(trace);
  });

  it('check: with the driver modules, exit 0 and no pin and no SPI touched (card 3.4)', async () => {
    const { code, trace } = await runHelper({}, ['check']);
    expect(code).toBe(0);
    expect(trace.events).toEqual([]);
  });

  it('check: a missing module (no spidev) exits with 12 and names the module and its Debian package', async () => {
    const { code, stderr, trace } = await runHelper({ fail: 'no-spidev' }, ['check']);
    expect(code).toBe(12);
    expect(stderr).toMatch(/missing Python modules: spidev \(install: sudo apt install python3-spidev\)/);
    expect(trace.events).toEqual([]);
  });

  it('power-off: no command on SPI, PWR low, exit 0', async () => {
    const { code, trace } = await runHelper({}, ['power-off']);
    expect(code).toBe(0);
    expect(commands(trace)).toEqual([]);
    expect(trace.pins[PWR]).toBe(0);
  });

  it('SIGTERM during the refresh: deep sleep, PWR cut, exit 9', async () => {
    const { tracePath, harnessArgs } = await files({ busy: 'stuck-low-after-refresh' });
    const child = spawn(python, [...harnessArgs, 'present', '--timeout', '60'], { stdio: ['pipe', 'ignore', 'pipe'], env: { PATH: '/usr/bin:/bin' } });
    let stderr = '';
    // The fake BUSY stays low after 0x12: when the helper is in that wait, stop it.
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      if (chunk.includes('BUSY stuck low')) child.kill('SIGTERM');
    });
    child.stdin.end(testFrame());
    const exited = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(code)));
    expect(await exited).toBe(9);
    expect(stderr).toMatch(/SIGTERM/);
    const trace = await readTrace(tracePath);
    expect(commands(trace).slice(-2)).toEqual([0x12, 0x07]);
    expectPanelOff(trace);
  });

  it('a closed stderr (the Node process stopped) does not stop the cleanup: SIGTERM still gives deep sleep, PWR cut, exit 9', async () => {
    const { tracePath, harnessArgs } = await files({ busy: 'stuck-low-after-refresh' });
    const child = spawn(python, [...harnessArgs, 'present', '--timeout', '60'], { stdio: ['pipe', 'ignore', 'pipe'], env: { PATH: '/usr/bin:/bin' } });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      if (!chunk.includes('BUSY stuck low')) return;
      // The reader of the pipe goes away first, then the signal comes: the log line of the
      // helper gets EPIPE.
      child.stderr.destroy();
      setTimeout(() => child.kill('SIGTERM'), 50);
    });
    child.stdin.end(testFrame());
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    expect(await exited).toBe(9);
    const trace = await readTrace(tracePath);
    expect(commands(trace).slice(-2)).toEqual([0x12, 0x07]);
    expectPanelOff(trace);
  });

  it('a timeout while the driver loads: exit 11 (PWR unknown, not "cut"), no pin touched', async () => {
    const { code, stderr, trace } = await runHelper({ slowLoad: 5 }, ['present', '--timeout', '0.3'], testFrame());
    expect(stderr).toMatch(/timeout/);
    expect(code).toBe(11);
    expect(trace.events).toEqual([]);
  });

  it('through the adapter: a BUSY that stays low makes present() fail, the panel sleeps and PWR is cut, and sleep() resolves', async () => {
    const { tracePath, harnessArgs } = await files({ busy: 'stuck-low-after-refresh' });
    const adapter = createHatEAdapter({
      timeoutMs: 500,
      startupMarginMs: 10_000,
      run: spawnHelperRunner({ command: python, commandArgs: harnessArgs, env: { PATH: '/usr/bin:/bin' } }),
    });
    const error = await adapter.present({ mode: 'full', bytes: testFrame() }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HatEHelperError);
    expect(error).toMatchObject({ failure: 'timeout', power: 'cut' });
    await adapter.sleep();
    expectPanelOff(await readTrace(tracePath));
  });
});
