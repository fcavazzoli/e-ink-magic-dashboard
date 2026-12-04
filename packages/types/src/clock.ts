// Time
export interface Clock {
  monotonicNow(): number; // ms from the SYSTEM boot (/proc/uptime at start-up + CLOCK_MONOTONIC of the process); never jumps; assumes the host does not suspend (ADR-0018)
  wallNow(): Date; // observedAt, badges, ctx.now
  isWallTimeSynced(): boolean;
  bootId(): string; // /proc/sys/kernel/random/boot_id
}
