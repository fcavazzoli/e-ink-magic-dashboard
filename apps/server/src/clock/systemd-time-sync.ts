import { accessSync, constants } from 'node:fs';

import type { TimeSyncWatch } from './time-sync.js';

/**
 * The file that systemd-timesyncd makes (and touches) after it synchronizes the system clock
 * [PROPOSED, ADR-0018, row "Time sync source"]. `/run` is a tmpfs: the file is gone after a reboot.
 */
export const TIMESYNCD_MARKER = '/run/systemd/timesync/synchronized';

/** The interval between two reads of the marker while the clock is not synced [PROPOSED, ADR-0018]. */
export const TIME_SYNC_POLL_MS = 5_000;

/** After this wait with no sync, `watch` warns one time (no systemd-timesyncd, no network) [PROPOSED, ADR-0018]. */
export const TIME_SYNC_WARN_AFTER_MS = 10 * 60_000;

export type SystemdTimeSyncOptions = {
  /**
   * `true` if the marker is there, `false` if it is not there yet. It throws if it cannot tell
   * (for example a permission error). Default: `accessSync` of `TIMESYNCD_MARKER`.
   */
  markerPresent?: () => boolean;
  /** Default: `TIME_SYNC_POLL_MS`. */
  pollMs?: number;
};

/** The default source: one `access` system call, no process, no shell. `ENOENT` is "not yet". */
export const markerPresentAt =
  (path: string) =>
  (): boolean => {
    try {
      accessSync(path, constants.F_OK);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  };

/**
 * The real `TimeSync` of the Pi (card 2.3): the clock is synced when the marker file of
 * systemd-timesyncd is there.
 * - It reads the marker one time at creation: if the clock was synced before the server started,
 *   it is synced at once, and there is no `time.synced` event. `watch` reads it again at once.
 * - `isSynced()` gives a stored value, never a new read. The value changes to `true` only in
 *   `watch` (its first read or a poll), immediately before `onSynced`, so no part of the server sees "synced" before
 *   the event comes.
 * - After "synced", the value never goes back to `false` and the polls stop: the port has no
 *   "unsynced" event, and the time stays near the real time after one sync.
 * - A marker that cannot be read counts as "not synced"; `warn` gets the first error of a read in
 *   `watch`. After `TIME_SYNC_WARN_AFTER_MS` with no sync, `warn` tells it one time.
 * The polls use the injected `Timers` (monotonic time, AGENTS.md rule 13).
 */
export function createSystemdTimeSync(options: SystemdTimeSyncOptions = {}): TimeSyncWatch {
  const markerPresent = options.markerPresent ?? markerPresentAt(TIMESYNCD_MARKER);
  const pollMs = options.pollMs ?? TIME_SYNC_POLL_MS;
  if (!(Number.isFinite(pollMs) && pollMs > 0)) throw new RangeError(`TimeSync: invalid poll interval ${pollMs} ms`);

  /** The marker, or the error of this read (`undefined` after a read that did not fail). */
  let lastError: { error: unknown } | undefined;
  const read = (): boolean => {
    try {
      const present = markerPresent();
      lastError = undefined;
      return present;
    } catch (error) {
      lastError = { error };
      return false;
    }
  };

  let synced = read();
  return {
    isSynced: () => synced,
    watch({ timers, onSynced, warn }) {
      if (synced) return () => undefined;
      let warnedError = false;
      let waitedMs = 0;
      let warnedWait = false;
      let cancel: (() => void) | undefined;
      // One read at once: the clock can sync between the creation and `start()` (a long migration).
      const check = (): boolean => {
        if (read()) {
          synced = true;
          cancel = undefined;
          onSynced();
          return true;
        }
        if (lastError !== undefined && !warnedError) {
          warnedError = true;
          warn(`TimeSync: cannot read ${TIMESYNCD_MARKER}; the clock counts as not synced`, lastError.error);
        }
        if (waitedMs >= TIME_SYNC_WARN_AFTER_MS && !warnedWait) {
          warnedWait = true;
          warn(`TimeSync: no time sync after ${TIME_SYNC_WARN_AFTER_MS / 60_000} min: no provider request until ${TIMESYNCD_MARKER} is there; is systemd-timesyncd active?`, undefined);
        }
        return false;
      };
      const poll = () => {
        waitedMs += pollMs;
        if (!check()) cancel = timers.after(pollMs, poll);
      };
      if (!check()) cancel = timers.after(pollMs, poll);
      return () => {
        cancel?.();
        cancel = undefined;
      };
    },
  };
}
