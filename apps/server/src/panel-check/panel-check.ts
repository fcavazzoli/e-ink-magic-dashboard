import { hatE, hatERefreshPolicy, packNibbles, SPECTRA6 } from '@magicdashboard/display';
import type { DisplayAdapter } from '@magicdashboard/display';
import type { Clock, IndexedFrame } from '@magicdashboard/types';

import type { LastRefresh } from '../store/repositories.js';

// The panel check of card 3.2 [PROPOSED, ADR-0018, row "HAT (E) panel check"]: one refresh of
// the HAT (E) through the adapter of card 3.2, with a test frame, on the Pi. It is a manual tool
// for tano (docs/hardware/checklist.md, item 4), not part of the server: it never runs while the
// server runs (the SPI lock), and it obeys the 180 s rule with the `last-refresh.json` of the
// server data folder (the same rule as the coordinator at start-up, ADR-0005), and writes it
// before its refresh (the start) and after it (the end), so the server waits too.

export type PanelCheckArgs = { fast: boolean; python?: string };

export const PANEL_CHECK_USAGE = 'usage (in the release folder): node app/dist/panel-check.js [--fast] [--python <path>] (default interpreter: python of the server config, /usr/bin/python3)';

/** Parses the arguments; `null` for an argument that is not known. */
export const parsePanelCheckArgs = (args: readonly string[]): PanelCheckArgs | null => {
  const parsed: PanelCheckArgs = { fast: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--fast') parsed.fast = true;
    else if (arg === '--python' && args[i + 1]?.startsWith('/') === true) parsed.python = args[++i]!;
    else return null;
  }
  return parsed;
};

/**
 * The time to wait before a refresh is permitted (0: now). The start-up rule of the coordinator
 * (ADR-0005): the same boot continues the cooldown of the last refresh; a different boot counts
 * from the boot (monotonic time 0); no last refresh: no wait.
 */
export const waitBeforeRefreshMs = (saved: LastRefresh | null, clock: Pick<Clock, 'bootId' | 'monotonicNow'>, minIntervalMs: number): number => {
  if (saved === null) return 0;
  const base = saved.bootId === clock.bootId() ? saved.endMono : 0;
  return Math.max(0, base + minIntervalMs - clock.monotonicNow());
};

/** Six vertical bars, one for each panel color in palette order (black, white, yellow, red, blue, green). */
export const testPattern = (): IndexedFrame => {
  const width = 800;
  const height = 480;
  const indices = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) indices[y * width + x] = SPECTRA6[Math.min(SPECTRA6.length - 1, Math.floor((x * SPECTRA6.length) / width))]!.index;
  }
  return { kind: 'indexed', width, height, indices, palette: hatE.palette ?? SPECTRA6 };
};

export type PanelCheckDeps = {
  args: readonly string[];
  clock: Pick<Clock, 'bootId' | 'monotonicNow'>;
  /** Takes the SPI lock of the server (rejects when the server runs). */
  lock: () => Promise<{ release(): Promise<void> }>;
  lastRefresh: { get(): Promise<LastRefresh | null>; set(value: LastRefresh): Promise<void> };
  createAdapter: (args: PanelCheckArgs) => DisplayAdapter;
  out: (line: string) => void;
};

/** Runs the check; resolves with the exit code of the process. */
export async function runPanelCheck(deps: PanelCheckDeps): Promise<number> {
  const args = parsePanelCheckArgs(deps.args);
  if (args === null) {
    deps.out(PANEL_CHECK_USAGE);
    return 2;
  }
  let lock: { release(): Promise<void> };
  try {
    lock = await deps.lock();
  } catch (error) {
    deps.out(`panel-check: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
  try {
    let waitMs: number;
    try {
      waitMs = waitBeforeRefreshMs(await deps.lastRefresh.get(), deps.clock, hatERefreshPolicy.minIntervalMs);
    } catch (error) {
      deps.out(`panel-check: cannot read the last refresh of the server: ${message(error)}. Nothing was sent to the panel.`);
      return 1;
    }
    if (waitMs > 0) {
      deps.out(`panel-check: the last refresh was less than ${String(hatERefreshPolicy.minIntervalMs / 1000)} s ago. Try again in ${String(Math.ceil(waitMs / 1000))} s. Nothing was sent to the panel.`);
      return 1;
    }
    deps.out('panel-check: no refresh in the last 180 s is recorded by the server. Stop every other program that uses the panel (for example: pkill -f epaper_clock.py) and wait 180 s after its last refresh before you run this check.');
    const bytes = packNibbles(testPattern());
    const adapter = deps.createAdapter(args);
    try {
      await adapter.initialize();
    } catch (error) {
      deps.out(`panel-check: ${message(error)}. Nothing was sent to the panel.`);
      return 1;
    }
    // The record of the attempt is saved BEFORE the present (the start time), so a check that
    // is killed during the refresh still blocks a second check (and the server) for 180 s; it is
    // saved again with the end time after the present.
    const start = deps.clock.monotonicNow();
    try {
      await deps.lastRefresh.set({ bootId: deps.clock.bootId(), endMono: start });
    } catch (error) {
      deps.out(`panel-check: cannot save the last refresh for the server: ${message(error)}. Nothing was sent to the panel.`);
      await adapter.dispose().catch(() => {});
      return 1;
    }
    let failure: unknown;
    let saveFailure: unknown;
    let sleepFailure: unknown;
    let end = start;
    try {
      deps.out(`panel-check: refresh with the ${args.fast ? 'FAST (0x30 = 0x07)' : 'driver default (0x30 = 0x03)'} mode...`);
      await adapter.present({ mode: 'full', bytes });
    } catch (error) {
      failure = error;
    } finally {
      end = deps.clock.monotonicNow();
      // A failed refresh also counts for the cooldown (ADR-0005). The panel sleeps also when the
      // save fails (AGENTS.md rule 5: each refresh ends in sleep(), also on errors).
      try {
        await deps.lastRefresh.set({ bootId: deps.clock.bootId(), endMono: end });
      } catch (error) {
        saveFailure = error;
      }
      try {
        await adapter.sleep();
      } catch (error) {
        sleepFailure = error;
      }
      await adapter.dispose().catch(() => {});
    }
    const seconds = ((end - start) / 1000).toFixed(1);
    if (failure !== undefined) {
      deps.out(`panel-check: FAILED after ${seconds} s: ${message(failure)}`);
    } else {
      deps.out(`panel-check: OK. The refresh took ${seconds} s (Python start, init, transfer, refresh and sleep). The panel shows six bars: black, white, yellow, red, blue, green.`);
    }
    if (saveFailure !== undefined) deps.out(`panel-check: the end of the refresh was not saved for the server (the start was): ${message(saveFailure)}`);
    if (sleepFailure !== undefined) deps.out(`panel-check: PWR could not be cut: ${message(sleepFailure)}`);
    return failure === undefined && saveFailure === undefined && sleepFailure === undefined ? 0 : 1;
  } finally {
    await lock.release();
  }
}
