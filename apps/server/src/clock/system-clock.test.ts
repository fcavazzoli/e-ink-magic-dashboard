import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSystemClock, type SystemClockOptions } from './system-clock.js';
import type { TimeSync } from './time-sync.js';

const bootIdText = '6f3b1c2e-9a7d-4e5f-8b21-0c4d5e6f7a8b\n';
// The format of /proc/uptime: seconds since the boot, then the idle seconds of all CPUs.
const uptimeText = '12345.67 45678.90\n';

let dir: string;
let bootIdPath: string;
let uptimePath: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'clock-'));
  bootIdPath = path.join(dir, 'boot_id');
  uptimePath = path.join(dir, 'uptime');
  writeFileSync(bootIdPath, bootIdText);
  writeFileSync(uptimePath, uptimeText);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const synced: TimeSync = { isSynced: () => true };

/** Injected process-local monotonic source and wall source that the test moves by hand. */
function sources() {
  const state = { processMs: 1_000.25, wallMs: Date.parse('2026-12-04T10:00:00.000Z') };
  const options = (timeSync: TimeSync = synced): SystemClockOptions => ({
    timeSync,
    bootIdPath,
    uptimePath,
    processMonotonicMs: () => state.processMs,
    wallNowMs: () => state.wallMs,
  });
  return { state, options };
}

describe('system clock', () => {
  it('counts the monotonic time from the system boot (/proc/uptime) and advances it with the process', () => {
    const { state, options } = sources();
    const clock = createSystemClock(options());

    expect(clock.monotonicNow()).toBe(12_345_670);
    state.processMs += 180_000;
    expect(clock.monotonicNow()).toBe(12_525_670);
  });

  it('reads /proc/uptime only at creation: a later change to the file does not move the time', () => {
    const { options } = sources();
    const clock = createSystemClock(options());
    writeFileSync(uptimePath, '1.00 1.00\n');
    expect(clock.monotonicNow()).toBe(12_345_670);
  });

  it('a jump of the wall-clock time does not change the monotonic time', () => {
    const { state, options } = sources();
    const clock = createSystemClock(options());

    state.wallMs += 2 * 365 * 24 * 3_600_000;

    expect(clock.monotonicNow()).toBe(12_345_670);
    expect(clock.wallNow().toISOString()).toBe('2028-12-03T10:00:00.000Z');
  });

  it('reads the boot id from boot_id, without the line break', () => {
    const { options } = sources();
    expect(createSystemClock(options()).bootId()).toBe('6f3b1c2e-9a7d-4e5f-8b21-0c4d5e6f7a8b');
  });

  it('isWallTimeSynced() delegates to the TimeSync port at each call', () => {
    let isSynced = false;
    const { options } = sources();
    const clock = createSystemClock(options({ isSynced: () => isSynced }));

    expect(clock.isWallTimeSynced()).toBe(false);
    isSynced = true;
    expect(clock.isWallTimeSynced()).toBe(true);
  });

  it('fails at creation with the path when a file is missing', () => {
    const { options } = sources();
    rmSync(uptimePath);
    expect(() => createSystemClock(options())).toThrow(uptimePath);
  });

  it.each(['', 'abc 1.0\n', '-5.0 1.0\n'])('fails with the path when /proc/uptime contains %j', (text) => {
    const { options } = sources();
    writeFileSync(uptimePath, text);
    expect(() => createSystemClock(options())).toThrow(uptimePath);
  });

  it.each(['', 'not-a-boot-id\n'])('fails with the path when boot_id contains %j', (text) => {
    const { options } = sources();
    writeFileSync(bootIdPath, text);
    expect(() => createSystemClock(options())).toThrow(bootIdPath);
  });
});
