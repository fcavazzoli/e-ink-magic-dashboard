import { randomUUID } from 'node:crypto';

import type { Clock } from '@magicdashboard/types';

import { createSystemClock } from './system-clock.js';
import type { TimeSync } from './time-sync.js';

export type DevelopmentClockOptions = {
  timeSync: TimeSync;
  /** The monotonic time since the start of this process in ms. Default: `performance.now()`. */
  processMonotonicMs?: () => number;
  /** The wall-clock time in ms since the epoch. Default: `Date.now()`. */
  wallNowMs?: () => number;
  /** Default: `randomUUID`. */
  newBootId?: () => string;
};

/**
 * The development `Clock` for a host without `/proc` (macOS) [PROPOSED, ADR-0018, card 1.24].
 * The monotonic time is the uptime of the process (`performance.now()`), and the `bootId` is a
 * new random id for each process (the prefix `dev-` shows it in the log): each start of the
 * process counts as a new boot at monotonic time 0, as after a reboot of the Pi. So the start-up
 * rule of ADR-0005 applies as after a reboot: with the 180 s policy (`simulateHatE`) the first
 * refresh waits until the process is 180 s old; with the file policy (0 s) it does not wait.
 * No system call (`os.uptime()` needs `sysctl` on macOS). Only for development: on Linux the
 * composition root always uses `createSystemClock` (ADR-0018, row "Monotonic time of the real
 * clock").
 */
export function createDevelopmentClock(options: DevelopmentClockOptions): Clock {
  const {
    timeSync,
    processMonotonicMs = () => performance.now(),
    wallNowMs = () => Date.now(),
    newBootId = randomUUID,
  } = options;
  const bootId = `dev-${newBootId()}`;
  return {
    monotonicNow: () => Math.round(processMonotonicMs()),
    wallNow: () => new Date(wallNowMs()),
    isWallTimeSynced: () => timeSync.isSynced(),
    bootId: () => bootId,
  };
}

export type HostClockOptions = {
  timeSync: TimeSync;
  /** Default: `process.platform`. */
  platform?: NodeJS.Platform;
};

/**
 * The `Clock` of the composition root: on Linux the real clock (`/proc/uptime` and the kernel
 * boot id; a missing file stops the start-up), on any other system the development clock. The
 * choice is by platform, never by a failure of the real clock: on the Pi a fallback would let
 * a restart loop refresh the panel at once.
 */
export function createHostClock(options: HostClockOptions): Clock {
  const platform = options.platform ?? process.platform;
  return platform === 'linux' ? createSystemClock({ timeSync: options.timeSync }) : createDevelopmentClock({ timeSync: options.timeSync });
}
