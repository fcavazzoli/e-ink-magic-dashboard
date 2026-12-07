import { accessSync, constants } from 'node:fs';

import type { TimeSyncWatch } from './time-sync.js';

/**
 * The file that systemd-timesyncd makes (and touches) after it synchronizes the system clock
 * [PROPOSED, ADR-0018, row "Time sync source"]. `/run` is a tmpfs: the file is gone after a reboot.
 */
export const TIMESYNCD_MARKER = '/run/systemd/timesync/synchronized';

/** The interval between two reads of the marker while the clock is not synced [PROPOSED, ADR-0018]. */
export const TIME_SYNC_POLL_MS = 5_000;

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
 *   it is synced at once, and there is no `time.synced` event.
 * - `isSynced()` gives a stored value, never a new read. The value changes to `true` only in a
 *   poll of `watch`, immediately before `onSynced`, so no part of the server sees "synced" before
 *   the event comes.
 * - After "synced", the value never goes back to `false` and the polls stop: the port has no
 *   "unsynced" event, and the time stays near the real time after one sync.
 * - A marker that cannot be read counts as "not synced"; `warn` gets the first error.
 * The polls use the injected `Timers` (monotonic time, AGENTS.md rule 13).
 */
export function createSystemdTimeSync(options: SystemdTimeSyncOptions = {}): TimeSyncWatch {
  const markerPresent = options.markerPresent ?? markerPresentAt(TIMESYNCD_MARKER);
  const pollMs = options.pollMs ?? TIME_SYNC_POLL_MS;
  if (!(Number.isFinite(pollMs) && pollMs > 0)) throw new RangeError(`TimeSync: invalid poll interval ${pollMs} ms`);

  let firstError: { error: unknown } | undefined;
  const read = (): boolean => {
    try {
      return markerPresent();
    } catch (error) {
      firstError ??= { error };
      return false;
    }
  };

  let synced = read();
  return {
    isSynced: () => synced,
    watch({ timers, onSynced, warn }) {
      let warned = false;
      const warnOnce = () => {
        if (warned || firstError === undefined) return;
        warned = true;
        warn(`TimeSync: cannot read ${TIMESYNCD_MARKER}; the clock counts as not synced`, firstError.error);
      };
      warnOnce();
      if (synced) return () => undefined;
      let cancel: (() => void) | undefined;
      const poll = () => {
        cancel = undefined;
        if (read()) {
          synced = true;
          onSynced();
          return;
        }
        warnOnce();
        cancel = timers.after(pollMs, poll);
      };
      cancel = timers.after(pollMs, poll);
      return () => {
        cancel?.();
        cancel = undefined;
      };
    },
  };
}
