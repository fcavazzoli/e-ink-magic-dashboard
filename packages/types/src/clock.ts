// Time
export interface Clock {
  monotonicNow(): number; // ms from the SYSTEM boot (CLOCK_MONOTONIC, base of /proc/uptime); never jumps
  wallNow(): Date; // observedAt, badges, ctx.now
  isWallTimeSynced(): boolean;
  bootId(): string; // /proc/sys/kernel/random/boot_id
}
