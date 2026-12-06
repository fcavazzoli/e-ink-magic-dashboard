/**
 * What the adapter knows about PWR after a run of the helper:
 * - `cut`: the helper cut PWR (module_exit or the PWR pin).
 * - `unchanged`: the helper did not touch the panel (usage error, wrong input length).
 * - `unknown`: the helper could not load the driver, crashed or was killed.
 * - `not-cut`: the helper tried and could not cut PWR.
 */
export type PowerState = 'cut' | 'unchanged' | 'unknown' | 'not-cut';

export type HatEFailure =
  | 'usage'
  | 'bad-input'
  | 'driver-unavailable'
  | 'init-failed'
  | 'timeout'
  | 'busy-never-low'
  | 'refresh-failed'
  | 'terminated'
  | 'stopped-during-load'
  | 'power-not-cut'
  | 'modules-missing'
  | 'crashed'
  | 'killed'
  | 'start-failed';

type Outcome = { readonly failure: HatEFailure | null; readonly power: PowerState; readonly message: string };

/** The exit codes of `python/hat_e_helper.py` (its header lists them). */
const EXIT_CODES: ReadonlyMap<number, Outcome> = new Map<number, Outcome>([
  [0, { failure: null, power: 'cut', message: 'the panel shows the frame and sleeps; PWR is cut' }],
  [2, { failure: 'usage', power: 'unchanged', message: 'the helper refused its arguments' }],
  [3, { failure: 'bad-input', power: 'unchanged', message: 'the helper did not get exactly 192000 bytes' }],
  [4, { failure: 'driver-unavailable', power: 'unknown', message: 'the official driver cannot load or cannot open the GPIO or SPI devices (another program uses the pins, for example the clock script? python3-spidev, python3-gpiozero or python3-pil missing?)' }],
  [5, { failure: 'init-failed', power: 'cut', message: 'the panel init failed; PWR is cut' }],
  [6, { failure: 'timeout', power: 'cut', message: 'timeout: BUSY stayed low; the panel was put to sleep and PWR is cut' }],
  [7, { failure: 'busy-never-low', power: 'cut', message: 'BUSY did not go low after the refresh command; PWR is cut' }],
  [8, { failure: 'refresh-failed', power: 'cut', message: 'the transfer or the refresh failed; PWR is cut' }],
  [9, { failure: 'terminated', power: 'cut', message: 'the helper was stopped by a signal; PWR is cut' }],
  [10, { failure: 'power-not-cut', power: 'not-cut', message: 'PWR could not be cut' }],
  [11, { failure: 'stopped-during-load', power: 'unknown', message: 'the helper was stopped (timeout or signal) while the driver loaded; PWR is unknown' }],
  [12, { failure: 'modules-missing', power: 'unchanged', message: 'a Python module of the driver is missing (the panel was not touched)' }],
]);

/** The outcome of one run from its exit code or its signal. */
export const outcomeOf = (exitCode: number | null, signal: string | null): Outcome => {
  if (exitCode === null) return { failure: 'killed', power: 'unknown', message: `the helper was killed by ${signal ?? 'a signal'}; PWR is unknown` };
  return EXIT_CODES.get(exitCode) ?? { failure: 'crashed', power: 'unknown', message: `the helper ended with the unexpected exit code ${String(exitCode)}; PWR is unknown` };
};
