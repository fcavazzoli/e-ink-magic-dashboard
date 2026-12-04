import type { Clock } from '@magicdashboard/types';
import type { TimeSync } from './time-sync.js';

export type FakeClockOptions = {
  /** Monotonic time at the start, in ms since the (fake) boot. Default: 0. */
  monotonicMs?: number;
  /** Wall-clock time at the start (ISO or ms since the epoch). Default: 2026-01-01T00:00:00Z. */
  wall?: string | number;
  /** Default: `fake-boot-0`. */
  bootId?: string;
  /** Default: always synced. */
  timeSync?: TimeSync;
};

/**
 * A `Clock` for tests. The monotonic time and the wall-clock time have separate controls:
 * a change to one never changes the other. There are no timers: nothing waits for real time.
 */
export type FakeClock = Clock & {
  /** Moves the monotonic time forward. A negative value is an error: it never goes back. */
  advanceMonotonic(ms: number): void;
  /** Moves the wall-clock time; a negative value is a jump back (an NTP correction, for example). */
  advanceWall(ms: number): void;
  setWall(wall: string | number): void;
  /** A new system boot: a new boot id, and the monotonic time starts again at 0. */
  reboot(bootId: string): void;
};

export function createFakeClock(options: FakeClockOptions = {}): FakeClock {
  const timeSync = options.timeSync ?? { isSynced: () => true };
  let monotonicMs = options.monotonicMs ?? 0;
  if (!(Number.isFinite(monotonicMs) && monotonicMs >= 0)) {
    throw new RangeError(`FakeClock: invalid monotonic time ${monotonicMs} ms`);
  }
  let wallMs = toMs(options.wall ?? '2026-01-01T00:00:00.000Z');
  let bootId = options.bootId ?? 'fake-boot-0';

  return {
    monotonicNow: () => monotonicMs,
    wallNow: () => new Date(wallMs),
    isWallTimeSynced: () => timeSync.isSynced(),
    bootId: () => bootId,
    advanceMonotonic(ms) {
      if (!(Number.isFinite(ms) && ms >= 0)) {
        throw new RangeError(`FakeClock: the monotonic time cannot go back (${ms} ms)`);
      }
      monotonicMs += ms;
    },
    advanceWall(ms) {
      wallMs = checkWallMs(wallMs + ms, `${wallMs} + ${ms}`);
    },
    setWall(wall) {
      wallMs = toMs(wall);
    },
    reboot(newBootId) {
      bootId = newBootId;
      monotonicMs = 0;
    },
  };
}

function toMs(wall: string | number): number {
  return checkWallMs(typeof wall === 'number' ? wall : Date.parse(wall), String(wall));
}

/** Rejects a value that gives an Invalid Date (NaN, Infinity, or outside the Date range). */
function checkWallMs(ms: number, input: string): number {
  if (Number.isNaN(new Date(ms).getTime())) {
    throw new RangeError(`FakeClock: invalid wall-clock time ${input}`);
  }
  return ms;
}
