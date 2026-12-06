import { describe, expect, it } from 'vitest';

import { createDevelopmentClock, createHostClock } from './host-clock.js';

const synced = { isSynced: () => true };

describe('createDevelopmentClock', () => {
  it('counts the monotonic time in whole ms from the start of the process', () => {
    let processMs = 5_000.2;
    const clock = createDevelopmentClock({ timeSync: synced, processMonotonicMs: () => processMs });
    expect(clock.monotonicNow()).toBe(5_000);
    processMs += 1_234.4;
    expect(clock.monotonicNow()).toBe(6_235);
  });

  it('gives each process a new boot id, marked as a development id', () => {
    const a = createDevelopmentClock({ timeSync: synced });
    const b = createDevelopmentClock({ timeSync: synced });
    expect(a.bootId()).toMatch(/^dev-[0-9a-f-]{36}$/);
    expect(a.bootId()).not.toBe(b.bootId());
    expect(a.bootId()).toBe(a.bootId());
  });

  it('reads the sync state from the TimeSync port', () => {
    let isSynced = false;
    const clock = createDevelopmentClock({ timeSync: { isSynced: () => isSynced } });
    expect(clock.isWallTimeSynced()).toBe(false);
    isSynced = true;
    expect(clock.isWallTimeSynced()).toBe(true);
  });
});

describe('createHostClock', () => {
  it('uses the development clock on a system other than Linux (no /proc)', () => {
    expect(createHostClock({ timeSync: synced, platform: 'darwin' }).bootId()).toMatch(/^dev-/);
  });

  it.runIf(process.platform !== 'linux')('on Linux it uses only the real clock, with no fallback when /proc is missing', () => {
    expect(() => createHostClock({ timeSync: synced, platform: 'linux' })).toThrow(/\/proc\//);
  });
});
