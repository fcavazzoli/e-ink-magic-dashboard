import { constants } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { hatE } from '../../hat-e/profile.js';
import { createHatEAdapter, HAT_E_FRAME_BYTES, HatEHelperError, hatEDevice } from './index.js';
import type { HelperRequest, HelperResult, HelperRunner } from './runner.js';

// The adapter with a fake helper runner: no process, no real time. Each test gives the results
// of the helper runs in order and reads the runs that the adapter asked for.

const frame = () => ({ mode: 'full' as const, bytes: new Uint8Array(HAT_E_FRAME_BYTES).fill(0x11) });
const exit = (exitCode: number | null, extra: Partial<HelperResult> = {}): HelperResult => ({ exitCode, signal: null, timedOut: false, stderr: '', ...extra });

const fakeRunner = (...results: (HelperResult | Error)[]) => {
  const runs: HelperRequest[] = [];
  const run: HelperRunner = async (request) => {
    runs.push(request);
    const next = results.shift();
    if (next === undefined) throw new Error('unexpected helper run');
    if (next instanceof Error) throw next;
    return next;
  };
  return { run, runs, modes: () => runs.map((r) => r.args[0]) };
};

const failureOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HatEHelperError);
  const { failure, power } = error as HatEHelperError;
  return { failure, power };
};

describe('HAT (E) adapter: present()', () => {
  it('gives the helper exactly the packed frame, with the driver default refresh mode and the 120 s limit', async () => {
    const helper = fakeRunner(exit(0));
    const adapter = createHatEAdapter({ run: helper.run });
    const request = frame();
    await adapter.present(request);
    expect(helper.runs).toHaveLength(1);
    expect(helper.runs[0]?.args).toEqual(['present', '--timeout', '120']);
    expect(helper.runs[0]?.input).toEqual(request.bytes);
    // Node waits longer than the helper: the helper must be able to cut PWR first.
    expect(helper.runs[0]?.timeoutMs).toBeGreaterThan(120_000);
  });

  it('asks for the FAST refresh mode only with the option', async () => {
    const helper = fakeRunner(exit(0));
    await createHatEAdapter({ run: helper.run, fast: true, timeoutMs: 60_000 }).present(frame());
    expect(helper.runs[0]?.args).toEqual(['present', '--timeout', '60', '--fast']);
  });

  it('sends a partial request to the window mode of the helper, with only the window bytes (ADR-0031 [PROPOSED])', async () => {
    const helper = fakeRunner(exit(0), exit(0));
    const adapter = createHatEAdapter({ run: helper.run });
    const bytes = new Uint8Array((12 * 3) / 2).fill(0x10);
    await adapter.present({ mode: 'partial', region: { x: 260, y: 7, w: 12, h: 3 }, bytes, fast: false });
    await adapter.present({ mode: 'partial', region: { x: 0, y: 0, w: 4, h: 1 }, bytes: new Uint8Array(2), fast: true });
    expect(helper.runs.map((run) => run.args)).toEqual([
      ['present-window', '--window', '260,7,12,3', '--timeout', '120'],
      ['present-window', '--window', '0,0,4,1', '--timeout', '120', '--fast'],
    ]);
    expect(helper.runs[0]?.input).toEqual(bytes);
  });

  it('rejects a partial request whose bytes do not fill its window', async () => {
    const helper = fakeRunner();
    await expect(createHatEAdapter({ run: helper.run }).present({ mode: 'partial', region: { x: 0, y: 0, w: 4, h: 2 }, bytes: new Uint8Array(3), fast: false })).rejects.toThrow(RangeError);
    expect(helper.runs).toEqual([]);
  });

  it('the device with partial: true has the windowed-refresh profile', () => {
    expect(hatEDevice({ partial: true }).profile.capabilities.partial).not.toBe(false);
    expect(hatEDevice().profile).toBe(hatE);
  });

  it('rejects a frame of the wrong length before it starts the helper', async () => {
    const helper = fakeRunner();
    const adapter = createHatEAdapter({ run: helper.run });
    for (const length of [0, HAT_E_FRAME_BYTES - 1, HAT_E_FRAME_BYTES + 1, 800 * 480]) {
      await expect(adapter.present({ mode: 'full', bytes: new Uint8Array(length) })).rejects.toThrow(RangeError);
    }
    expect(helper.runs).toEqual([]);
  });

  it('BUSY that stays low: present() fails at the timeout, and the panel already sleeps with PWR cut (sleep() needs no new run)', async () => {
    const helper = fakeRunner(exit(6, { stderr: 'hat_e_helper: timeout: the panel did not finish in 120 s (BUSY stayed low)' }));
    const adapter = createHatEAdapter({ run: helper.run });
    const error = adapter.present(frame());
    expect(await failureOf(error)).toEqual({ failure: 'timeout', power: 'cut' });
    await expect(error).rejects.toThrow(/BUSY stayed low/);
    await adapter.sleep();
    expect(helper.modes()).toEqual(['present']);
  });

  it('BUSY that never goes low after the refresh command: present() fails, not a false success', async () => {
    const helper = fakeRunner(exit(7));
    const adapter = createHatEAdapter({ run: helper.run });
    expect(await failureOf(adapter.present(frame()))).toEqual({ failure: 'busy-never-low', power: 'cut' });
  });

  it('a helper that crashes: present() fails, and sleep() cuts PWR with a power-off run', async () => {
    const helper = fakeRunner(exit(1, { stderr: 'Traceback (most recent call last): ...' }), exit(0));
    const adapter = createHatEAdapter({ run: helper.run });
    expect(await failureOf(adapter.present(frame()))).toEqual({ failure: 'crashed', power: 'unknown' });
    await adapter.sleep();
    expect(helper.modes()).toEqual(['present', 'power-off']);
  });

  it('a helper that hangs and is killed by Node: present() fails with a timeout, and sleep() cuts PWR', async () => {
    const helper = fakeRunner(exit(null, { signal: 'SIGKILL', timedOut: true }), exit(0));
    const adapter = createHatEAdapter({ run: helper.run });
    expect(await failureOf(adapter.present(frame()))).toEqual({ failure: 'timeout', power: 'unknown' });
    await adapter.sleep();
    expect(helper.modes()).toEqual(['present', 'power-off']);
  });

  it('a helper stopped while the driver loads (exit 11) after a crash: PWR stays unknown, and sleep() cuts it with a power-off run', async () => {
    const helper = fakeRunner(exit(1), exit(11), exit(0));
    const adapter = createHatEAdapter({ run: helper.run });
    await failureOf(adapter.present(frame()));
    expect(await failureOf(adapter.present(frame()))).toEqual({ failure: 'stopped-during-load', power: 'unknown' });
    await adapter.sleep();
    expect(helper.modes()).toEqual(['present', 'present', 'power-off']);
  });

  it('a helper that stops on the SIGTERM of the Node timeout and cuts PWR: no power-off run is necessary', async () => {
    const helper = fakeRunner(exit(9, { timedOut: true }));
    const adapter = createHatEAdapter({ run: helper.run });
    expect(await failureOf(adapter.present(frame()))).toEqual({ failure: 'timeout', power: 'cut' });
    await adapter.sleep();
    expect(helper.modes()).toEqual(['present']);
  });

  it('an interpreter that does not start: present() fails, and sleep() rejects because it also cannot cut PWR', async () => {
    const enoent = Object.assign(new Error('spawn /usr/bin/python3 ENOENT'), { code: 'ENOENT' });
    const helper = fakeRunner(enoent, enoent);
    const adapter = createHatEAdapter({ run: helper.run });
    expect(await failureOf(adapter.present(frame()))).toEqual({ failure: 'start-failed', power: 'unknown' });
    expect(await failureOf(adapter.sleep())).toEqual({ failure: 'start-failed', power: 'unknown' });
  });
});

describe('HAT (E) adapter: sleep()', () => {
  it('before any present, cuts PWR once with a power-off run (the state of PWR is not known)', async () => {
    const helper = fakeRunner(exit(0));
    const adapter = createHatEAdapter({ run: helper.run });
    await adapter.sleep();
    await adapter.sleep();
    expect(helper.modes()).toEqual(['power-off']);
  });

  it('after a successful present, resolves without a new run: the helper put the panel to sleep and cut PWR', async () => {
    const helper = fakeRunner(exit(0));
    const adapter = createHatEAdapter({ run: helper.run });
    await adapter.present(frame());
    await adapter.sleep();
    expect(helper.modes()).toEqual(['present']);
  });

  it('rejects only if PWR could not be cut', async () => {
    const notCut = fakeRunner(exit(10, { stderr: 'hat_e_helper: the PWR pin could not be set low' }));
    expect(await failureOf(createHatEAdapter({ run: notCut.run }).sleep())).toEqual({ failure: 'power-not-cut', power: 'not-cut' });

    const noDriver = fakeRunner(exit(4));
    expect(await failureOf(createHatEAdapter({ run: noDriver.run }).sleep())).toEqual({ failure: 'driver-unavailable', power: 'unknown' });

    // A power-off run that Node stopped, but that still cut PWR before it ended: resolves.
    const slow = fakeRunner(exit(0, { timedOut: true }));
    await createHatEAdapter({ run: slow.run }).sleep();
  });

  it('a wrong-length frame does not change what sleep() knows about PWR', async () => {
    const helper = fakeRunner(exit(0));
    const adapter = createHatEAdapter({ run: helper.run });
    await adapter.present(frame());
    await expect(adapter.present({ mode: 'full', bytes: new Uint8Array(3) })).rejects.toThrow(RangeError);
    await adapter.sleep();
    expect(helper.modes()).toEqual(['present']);
  });
});

describe('HAT (E) adapter: initialize()', () => {
  it('names each missing file (interpreter, helper, SPI or GPIO device) and runs no helper', async () => {
    const helper = fakeRunner();
    const present = new Set(['/usr/bin/python3', '/dev/gpiochip0']);
    const adapter = createHatEAdapter({
      run: helper.run,
      helperPath: '/opt/helper.py',
      access: async (path) => {
        if (!present.has(path)) throw Object.assign(new Error(`ENOENT ${path}`), { code: 'ENOENT' });
      },
    });
    await expect(adapter.initialize()).rejects.toThrow('HAT (E) adapter: missing /opt/helper.py, /dev/spidev0.0');
    expect(helper.runs).toEqual([]);
  });

  it('a device that exists but that this user cannot read and write is named as not accessible (card 3.4)', async () => {
    const helper = fakeRunner();
    const adapter = createHatEAdapter({
      run: helper.run,
      access: async (path, mode) => {
        // /dev/spidev0.0 is crw-rw---- root:spi: it exists, but the user is not in the group spi.
        if (path === '/dev/spidev0.0' && (mode & constants.W_OK) !== 0) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    });
    await expect(adapter.initialize()).rejects.toThrow(/not accessible for this user \/dev\/spidev0\.0 .*groups spi and gpio/);
    expect(helper.runs).toEqual([]);
  });

  it('an interpreter without execute access is named as not accessible, without the advice about the groups of the devices', async () => {
    const helper = fakeRunner();
    const adapter = createHatEAdapter({
      run: helper.run,
      python: '/opt/venv/bin/python3',
      access: async (path) => {
        if (path === '/opt/venv/bin/python3') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    });
    const initialized = adapter.initialize();
    await expect(initialized).rejects.toThrow(/not accessible for this user \/opt\/venv\/bin\/python3 \(the interpreter needs execute access/);
    await expect(initialized).rejects.not.toThrow(/groups spi and gpio/);
    expect(helper.runs).toEqual([]);
  });

  it('a check that passes does not count as a PWR cut: a sleep() before any present still runs power-off', async () => {
    const helper = fakeRunner(exit(0), exit(0));
    const adapter = createHatEAdapter({ run: helper.run, access: async () => undefined });
    await adapter.initialize();
    await adapter.sleep();
    expect(helper.modes()).toEqual(['check', 'power-off']);
  });

  it('with all the files in place, runs the helper once in check mode (no frame) and resolves', async () => {
    const helper = fakeRunner(exit(0));
    await createHatEAdapter({ run: helper.run, access: async () => undefined }).initialize();
    expect(helper.runs.map((run) => run.args)).toEqual([['check']]);
    expect(helper.runs[0]?.input).toBeUndefined();
  });

  it('a missing Python module stops the start-up with the text of the helper, and the panel is not touched', async () => {
    const helper = fakeRunner(exit(12, { stderr: 'hat_e_helper: missing Python modules: spidev (install: sudo apt install python3-spidev)' }));
    const adapter = createHatEAdapter({ run: helper.run, access: async () => undefined });
    const initialized = adapter.initialize();
    await expect(initialized).rejects.toThrow(/HAT \(E\) adapter: check: a Python module of the driver is missing[\s\S]*missing Python modules: spidev/);
    expect(await failureOf(initialized)).toEqual({ failure: 'modules-missing', power: 'unchanged' });
    // The helper text is also in the stderr field of the error (for a caller or a log field).
    expect(await initialized.catch((e: unknown) => (e as HatEHelperError).stderr)).toMatch(/missing Python modules: spidev/);
    expect(helper.modes()).toEqual(['check']);
  });
});

describe('hatEDevice', () => {
  it('puts the hat-e profile together with the helper adapter', () => {
    const device = hatEDevice({ run: fakeRunner().run });
    expect(device.profile).toBe(hatE);
  });

  it('gives the metric kind and the fixed code of a failed present, never the text of the error (card 2.14)', async () => {
    const kindOf = async (result: HelperResult) => {
      const device = hatEDevice({ run: fakeRunner(result).run });
      const error = await device.adapter.present(frame()).then(
        () => undefined,
        (e: unknown) => e,
      );
      return device.failureOf?.(error);
    };
    expect(await kindOf(exit(6))).toEqual({ kind: 'busy', code: 'timeout' });
    expect(await kindOf(exit(7))).toEqual({ kind: 'busy', code: 'busy-never-low' });
    expect(await kindOf(exit(4))).toEqual({ kind: 'spi', code: 'driver-unavailable' });
    expect(await kindOf(exit(8))).toEqual({ kind: 'spi', code: 'refresh-failed' });
    expect(await kindOf(exit(null, { signal: 'SIGKILL' }))).toEqual({ kind: 'other', code: 'killed' });
    // An error that is not of the helper (a wrong frame length): no code of its own.
    const device = hatEDevice({ run: fakeRunner().run });
    const wrongLength = await device.adapter.present({ mode: 'full', bytes: new Uint8Array(1) }).catch((e: unknown) => e);
    expect(device.failureOf?.(wrongLength)).toEqual({ kind: 'other', code: 'unknown' });
  });
});
