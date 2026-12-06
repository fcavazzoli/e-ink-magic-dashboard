import type { Interval } from './stats.js';

// Pure helpers of the benchmark of card 1.40: which render of the server is which, the errors of
// a run, and the problems that make the numbers of a run not valid.

/** The `/proc` values of one child (Linux only; `null` on other systems). */
export type ProcPeak = { vmHwmBytes: number | null; vmSwapMaxBytes: number | null; systemSwapUsedBeforeBytes: number | null; systemSwapUsedMaxBytes: number | null };

/** A child process that ended without a result (for example `SIGILL` of a native module). */
export class ChildFailure extends Error {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly proc: ProcPeak;

  constructor(message: string, exitCode: number | null, signal: NodeJS.Signals | null, proc: ProcPeak) {
    super(message);
    this.exitCode = exitCode;
    this.signal = signal;
    this.proc = proc;
  }
}

/**
 * The error of a server run that the driver stopped. When the child ended on its own before the
 * driver stopped it, its failure (a signal, a message) is the cause. Otherwise the driver stopped
 * the child (`SIGTERM`) because of its own error (a timeout, an API response of 4xx or 5xx): that
 * error is the cause, and the end of the child is only its `cause`.
 */
export const serverRunError = (driverError: unknown, endedBeforeKill: boolean, childOutcome: unknown): Error => {
  if (endedBeforeKill && childOutcome instanceof ChildFailure) return childOutcome;
  const message = driverError instanceof Error ? driverError.message : String(driverError);
  return childOutcome instanceof ChildFailure ? new Error(message, { cause: childOutcome }) : new Error(message);
};

/** The JSON of a run that failed: the message, the exit code, the signal and `/proc` of the child. */
export const failureOf = (error: unknown) => {
  if (error instanceof ChildFailure) return { failed: true, message: error.message, exitCode: error.exitCode, signal: error.signal, proc: error.proc };
  const child = error instanceof Error && error.cause instanceof ChildFailure ? error.cause : null;
  return {
    failed: true,
    message: error instanceof Error ? error.message : String(error),
    exitCode: null,
    signal: null,
    // The driver stopped the child: how it ended, and its `/proc` values until then.
    stoppedChild: child === null ? null : { message: child.message, exitCode: child.exitCode, signal: child.signal },
    proc: child?.proc ?? null,
  };
};

/** One render of the server, as the child reports it (from the log lines of the coordinator). */
export type RenderReport = Interval & {
  /** The dashboard of the render (`dashboardId` of the "render started" line). */
  readonly dashboardId: string | null;
  /** `true` for "render failed". */
  readonly failed: boolean;
  /** The number of tiles that failed in the render (the "a widget failed" lines). */
  readonly tileErrors: number;
};

/**
 * The index of the first render of `dashboardId` at index `from` or after, or `-1`. The driver
 * gives as `from` the number of renders before its API call: a render of another dashboard (for
 * example a new snapshot of the system provider) or an earlier render is never taken.
 */
export const findRender = (renders: readonly RenderReport[], dashboardId: string, from: number): number =>
  renders.findIndex((render, index) => index >= from && render.dashboardId === dashboardId);

/** The frames of a direct run: the tile errors of each one. */
export type DirectFrames = {
  readonly startup: { readonly tileErrors: readonly string[] };
  readonly change: { readonly tileErrors: readonly string[] };
  readonly warmTileErrors: readonly (readonly string[])[];
};

/**
 * The problems that make the numbers of a direct run not valid: a frame with an error tile is
 * not the frame that the benchmark measures (the error tile costs less than the widget).
 */
export const directProblems = (run: DirectFrames): string[] => [
  ...(run.startup.tileErrors.length > 0 ? [`start-up frame: ${run.startup.tileErrors.length} error tile(s)`] : []),
  ...(run.change.tileErrors.length > 0 ? [`change frame: ${run.change.tileErrors.length} error tile(s)`] : []),
  ...run.warmTileErrors.flatMap((errors, index) => (errors.length > 0 ? [`warm frame ${index + 1}: ${errors.length} error tile(s)`] : [])),
];

/** The problems that make the numbers of a server run not valid: a failed render, or a render with error tiles. */
export const serverProblems = (renders: readonly RenderReport[]): string[] =>
  renders.flatMap((render, index) => [
    ...(render.failed ? [`render ${index + 1} (${render.dashboardId ?? 'unknown dashboard'}) failed`] : []),
    ...(render.tileErrors > 0 ? [`render ${index + 1} (${render.dashboardId ?? 'unknown dashboard'}): ${render.tileErrors} error tile(s)`] : []),
  ]);
