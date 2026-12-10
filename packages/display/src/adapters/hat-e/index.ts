import { access, constants } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { DisplayFailure, DisplayFailureKind, IndexedFrame, PresentRequest } from '@magicdashboard/types';

import { hatE, hatEPartial } from '../../hat-e/profile.js';
import type { DisplayAdapter, DisplayDevice } from '../../profile.js';
import { outcomeOf, type HatEFailure, type PowerState } from './exit-codes.js';
import { spawnHelperRunner, type HelperResult, type HelperRunner } from './runner.js';

/** The packed frame of the HAT (E): 800 × 480 pixels, two pixels for each byte (ADR-0009). */
export const HAT_E_FRAME_BYTES = 192_000;

/**
 * The helper script (ADR-0021). The path is relative to this module, so it is the same in
 * `src/adapters/hat-e/` (tests) and in `dist/adapters/hat-e/` (build and artifact): the
 * `python` folder of the package (`files` of package.json) is next to `src` and `dist`.
 */
export const HAT_E_HELPER_PATH = fileURLToPath(new URL('../../../python/hat_e_helper.py', import.meta.url));

/** Defaults [PROPOSED, ADR-0018, row "HAT (E) helper"]. */
export const HAT_E_DEFAULTS = Object.freeze({
  python: '/usr/bin/python3',
  /** The helper limit for one whole present (init + transfer + refresh); 4× the slowest measured refresh (30.3 s). */
  timeoutMs: 120_000,
  /** Node waits this much longer than the helper limit (Python start, the 2 s of the sleep, the PWR cut). */
  startupMarginMs: 30_000,
  /** After SIGTERM, the time before SIGKILL (longer than the 2 s of the deep sleep). */
  killGraceMs: 10_000,
  /** The limit of the `power-off` run of `sleep()`. */
  powerOffTimeoutMs: 30_000,
  /** The limit of the `check` run of `initialize()` (Python start and the module search; about 1 s on the Pi 2) [PROPOSED, card 3.4]. */
  checkTimeoutMs: 30_000,
  /** The files that must exist before the adapter can work on the Pi. */
  devices: Object.freeze(['/dev/spidev0.0', '/dev/gpiochip0']),
  /** The environment of the helper: only a PATH for the board detection of `epdconfig.py`. */
  env: Object.freeze({ PATH: '/usr/bin:/bin' }),
  /**
   * The working folder of the helper: a writable folder, not the release folder (the GPIO
   * library under gpiozero, lgpio, can write small files to its working folder).
   */
  cwd: '/tmp',
});

export type HatEAdapterOptions = {
  /** The Python 3 interpreter (absolute path). Default `/usr/bin/python3`. */
  python?: string;
  /** Default: `HAT_E_HELPER_PATH`. */
  helperPath?: string;
  /** Register 0x30 = 0x07 (about 15 s) instead of the driver default 0x03 (about 30 s). Default false [PROPOSED]. */
  fast?: boolean;
  timeoutMs?: number;
  startupMarginMs?: number;
  killGraceMs?: number;
  powerOffTimeoutMs?: number;
  checkTimeoutMs?: number;
  devices?: readonly string[];
  /** Default: `spawnHelperRunner` with `python -I -B <helperPath>` and the fixed environment. */
  run?: HelperRunner;
  /** Default: `access` of `node:fs/promises`. */
  access?: (path: string, mode: number) => Promise<void>;
};

const codeOf = (error: unknown): unknown => (typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined);

/** A failed run of the helper. `power` tells what the adapter knows about PWR after it. */
export class HatEHelperError extends Error {
  override readonly name = 'HatEHelperError';
  constructor(
    readonly failure: HatEFailure,
    readonly power: PowerState,
    message: string,
    readonly stderr: string = '',
    options?: { cause?: unknown },
  ) {
    super(stderr === '' ? message : `${message}\n${stderr}`, options);
  }
}

/**
 * The HAT (E) adapter of card 3.2 (ADR-0012 `DisplayAdapter`, ADR-0021): each `present()` runs
 * the helper once. The helper does init, transfer, refresh, deep sleep and the PWR cut, also on
 * a timeout or an error, so the panel sleeps after each refresh. `present()` rejects when the
 * helper fails. `sleep()` resolves at once when the last `present` or `power-off` run confirmed the
 * PWR cut (the `check` run of `initialize()` does not touch the pins, so it never does); else it runs
 * the helper in `power-off` mode, and rejects only if that run also could not cut PWR.
 */
export const createHatEAdapter = (options: HatEAdapterOptions = {}): DisplayAdapter => {
  const python = options.python ?? HAT_E_DEFAULTS.python;
  const helperPath = options.helperPath ?? HAT_E_HELPER_PATH;
  const timeoutMs = options.timeoutMs ?? HAT_E_DEFAULTS.timeoutMs;
  const startupMarginMs = options.startupMarginMs ?? HAT_E_DEFAULTS.startupMarginMs;
  const killGraceMs = options.killGraceMs ?? HAT_E_DEFAULTS.killGraceMs;
  const powerOffTimeoutMs = options.powerOffTimeoutMs ?? HAT_E_DEFAULTS.powerOffTimeoutMs;
  const checkTimeoutMs = options.checkTimeoutMs ?? HAT_E_DEFAULTS.checkTimeoutMs;
  const devices = options.devices ?? HAT_E_DEFAULTS.devices;
  const checkAccess = options.access ?? access;
  const run = options.run ?? spawnHelperRunner({ command: python, commandArgs: ['-I', '-B', helperPath], env: HAT_E_DEFAULTS.env, cwd: HAT_E_DEFAULTS.cwd });

  // Unknown at the start: the first `sleep()` cuts PWR also if nothing was presented.
  let powerCutConfirmed = false;

  const runHelper = async (args: readonly string[], input: Uint8Array | undefined, limitMs: number): Promise<HelperResult> => {
    try {
      return await run({ args, ...(input === undefined ? {} : { input }), timeoutMs: limitMs, killGraceMs });
    } catch (error) {
      powerCutConfirmed = false;
      throw new HatEHelperError('start-failed', 'unknown', `the helper did not start (${python} ${helperPath}): ${error instanceof Error ? error.message : String(error)}`, '', { cause: error });
    }
  };

  /** The error of a result, or `null` on success. It does not change the PWR state. */
  const errorOf = (result: HelperResult, what: string, limitMs: number): HatEHelperError | null => {
    const outcome = outcomeOf(result.exitCode, result.signal);
    if (result.timedOut) {
      return new HatEHelperError('timeout', outcome.power, `${what}: no result after ${String(Math.round(limitMs / 1000))} s, the helper was stopped (${outcome.message})`, result.stderr);
    }
    if (outcome.failure === null) return null;
    return new HatEHelperError(outcome.failure, outcome.power, `${what}: ${outcome.message}`, result.stderr);
  };

  /**
   * For a run that drives the pins (`present`, `power-off`): updates the PWR state from the
   * result, then returns its error, or `null` on success.
   */
  const check = (result: HelperResult, what: string, limitMs: number): HatEHelperError | null => {
    const { power } = outcomeOf(result.exitCode, result.signal);
    if (power === 'cut') powerCutConfirmed = true;
    else if (power !== 'unchanged') powerCutConfirmed = false;
    return errorOf(result, what, limitMs);
  };

  return {
    initialize: async () => {
      // Opens nothing (each present starts a new helper), and does not touch the panel. It
      // checks that the interpreter and the helper exist, that the SPI and GPIO devices exist and
      // that this user can read and write them, and then runs the helper in `check` mode (it
      // only looks for the Python modules of the driver, it does not load the driver). So a
      // missing device, interpreter or module stops the start-up with an error that names it.
      // The `check` run does not touch the pins, so it does not change what the adapter knows
      // about PWR: the first `sleep()` still runs `power-off`.
      const missing: string[] = [];
      const deniedFiles: string[] = [];
      const deniedDevices: string[] = [];
      const deviceMode = constants.R_OK | constants.W_OK;
      const entries = [
        { path: python, mode: constants.X_OK, denied: deniedFiles },
        { path: helperPath, mode: constants.R_OK, denied: deniedFiles },
        ...devices.map((device) => ({ path: device, mode: deviceMode, denied: deniedDevices })),
      ];
      for (const { path, mode, denied } of entries) {
        await checkAccess(path, mode).catch((error: unknown) => (codeOf(error) === 'ENOENT' ? missing : denied).push(path));
      }
      const problems = [
        ...(missing.length > 0 ? [`missing ${missing.join(', ')}`] : []),
        ...(deniedFiles.length > 0 ? [`not accessible for this user ${deniedFiles.join(', ')} (the interpreter needs execute access, the helper read access)`] : []),
        ...(deniedDevices.length > 0 ? [`not accessible for this user ${deniedDevices.join(', ')} (a device needs read and write access: is the user in the groups spi and gpio?)`] : []),
      ];
      if (problems.length > 0) throw new Error(`HAT (E) adapter: ${problems.join('; ')}`);
      const error = errorOf(await runHelper(['check'], undefined, checkTimeoutMs), 'HAT (E) adapter: check', checkTimeoutMs);
      if (error !== null) throw error;
    },
    present: async (req: PresentRequest) => {
      const fast = options.fast === true || (req.mode === 'partial' && req.fast);
      const common = ['--timeout', String(timeoutMs / 1000), ...(fast ? ['--fast'] : [])];
      let args: string[];
      if (req.mode === 'partial') {
        // One window with command 0x83 (ADR-0031 [PROPOSED]): the helper checks the alignment and the box again.
        const { x, y, w, h } = req.region;
        if (req.bytes.length !== (w * h) / 2) {
          throw new RangeError(`HAT (E) adapter: a window of ${String(w)}×${String(h)} has ${String((w * h) / 2)} bytes, not ${String(req.bytes.length)}`);
        }
        args = ['present-window', '--window', `${String(x)},${String(y)},${String(w)},${String(h)}`, ...common];
      } else {
        if (req.bytes.length !== HAT_E_FRAME_BYTES) {
          throw new RangeError(`HAT (E) adapter: a frame has ${String(HAT_E_FRAME_BYTES)} bytes, not ${String(req.bytes.length)}`);
        }
        args = ['present', ...common];
      }
      const limitMs = timeoutMs + startupMarginMs;
      const error = check(await runHelper(args, req.bytes, limitMs), 'present', limitMs);
      if (error !== null) throw error;
    },
    sleep: async () => {
      if (powerCutConfirmed) return;
      const error = check(await runHelper(['power-off'], undefined, powerOffTimeoutMs), 'power-off', powerOffTimeoutMs);
      if (error !== null && !powerCutConfirmed) throw error;
    },
    dispose: async () => {},
  };
};

/**
 * The metric kind of each failure of the helper (card 2.14) [PROPOSED, ADR-0018, row "Health and
 * metrics"]: `busy` for the BUSY line, `spi` for the driver, the GPIO and SPI devices, the init and
 * the transfer, `other` for the helper process itself (arguments, start, signals, PWR).
 */
const FAILURE_KINDS: Readonly<Record<HatEFailure, DisplayFailureKind>> = {
  timeout: 'busy',
  'busy-never-low': 'busy',
  'driver-unavailable': 'spi',
  'init-failed': 'spi',
  'refresh-failed': 'spi',
  usage: 'other',
  'bad-input': 'other',
  terminated: 'other',
  'stopped-during-load': 'other',
  'power-not-cut': 'other',
  'modules-missing': 'other',
  crashed: 'other',
  killed: 'other',
  'start-failed': 'other',
};

/** The kind and the code of an error of the HAT (E) adapter: the `failure` of a helper error, else `other`/`unknown`. */
export const hatEFailureOf = (error: unknown): DisplayFailure =>
  error instanceof HatEHelperError ? { kind: FAILURE_KINDS[error.failure], code: error.failure } : { kind: 'other', code: 'unknown' };

/**
 * The HAT (E) device: the pure profile `hatE` and the helper adapter (ADR-0012, ADR-0021). With
 * `partial: true`, the profile `hatEPartial`: windowed refreshes and a refresh every 2 min
 * (ADR-0031 [PROPOSED], NOT TESTED ON THE PANEL).
 */
export const hatEDevice = (options: HatEAdapterOptions & { partial?: boolean } = {}): DisplayDevice<IndexedFrame> => ({
  profile: options.partial === true ? hatEPartial : hatE,
  adapter: createHatEAdapter(options),
  failureOf: hatEFailureOf,
});
