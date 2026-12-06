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

/**
 * The development `TimeSync` (card 1.21): it always says "synced" and never publishes
 * `time.synced`. The real version for the Pi is card 2.3.
 */
export const createDevelopmentTimeSync = (): TimeSync => ({ isSynced: () => true });
