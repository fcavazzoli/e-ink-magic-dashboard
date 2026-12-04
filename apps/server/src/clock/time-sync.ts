/**
 * Port: is the wall-clock time synchronized (NTP, `time-sync.target`)?
 * `Clock.isWallTimeSynced()` reads it. Card 1.21 adds the `time.synced` event and the
 * development version, which always says "synced" (architecture §5, unsynced clock).
 */
export interface TimeSync {
  isSynced(): boolean;
}
