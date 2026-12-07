import type { Timers } from '@magicdashboard/sdk/provider';

/**
 * Port: is the wall-clock time synchronized (NTP, `time-sync.target`)?
 * `Clock.isWallTimeSynced()` reads it. When the time becomes synced, the real version (card 2.3)
 * publishes `time.synced` on the bus (architecture §5, unsynced clock).
 *
 * Contract: when the answer of `isSynced()` changes to `true`, `time.synced` follows. The
 * scheduler drops a timer that ends while the clock is not synced, and sets the timers again
 * only at that event.
 */
export interface TimeSync {
  isSynced(): boolean;
}

/** What `TimeSyncWatch.watch` gets from the composition root. */
export type TimeSyncWatchOptions = {
  /** The timers of the server (monotonic time; fake timers in tests). */
  timers: Timers;
  /** Called one time, just after `isSynced()` changes to `true`. The server publishes `time.synced` here. */
  onSynced: () => void;
  /** A source that cannot be read (not "not synced yet"). Called at most one time. */
  warn: (message: string, error: unknown) => void;
};

/**
 * A `TimeSync` that tells when it becomes synced (card 2.3). The composition root makes it before
 * the bus exists (the clock reads it), so the server calls `watch` in `start()`, after the
 * scheduler subscribed to `time.synced`, and the returned function in `stop()`.
 */
export interface TimeSyncWatch extends TimeSync {
  watch(options: TimeSyncWatchOptions): () => void;
}

/**
 * The development `TimeSync` (card 1.21): it always says "synced" and never publishes
 * `time.synced`. The composition root uses it when the environment is not `production`
 * (`pnpm dev:server` on macOS); the Pi uses `createSystemdTimeSync` (card 2.3).
 */
export const createDevelopmentTimeSync = (): TimeSyncWatch => ({ isSynced: () => true, watch: () => () => undefined });
