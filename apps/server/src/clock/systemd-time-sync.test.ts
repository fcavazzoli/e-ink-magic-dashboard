import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFakeClock } from './fake-clock.js';
import { createFakeTimers } from './fake-timers.js';
import { TIME_SYNC_POLL_MS, TIME_SYNC_WARN_AFTER_MS, createSystemdTimeSync, markerPresentAt } from './systemd-time-sync.js';

const setup = (present: () => boolean) => {
  const clock = createFakeClock();
  const timers = createFakeTimers(clock);
  const synced: boolean[] = [];
  const warnings: string[] = [];
  const timeSync = createSystemdTimeSync({ markerPresent: present });
  const watch = () =>
    timeSync.watch({
      timers,
      // What the server sees when it publishes `time.synced`: the port must already say "synced".
      onSynced: () => void synced.push(timeSync.isSynced()),
      warn: (message) => void warnings.push(message),
    });
  return { timers, timeSync, synced, warnings, watch };
};

describe('createSystemdTimeSync', () => {
  it('is not synced until the marker is there; then it says synced before it calls onSynced, one time', () => {
    const marker = { present: false };
    const t = setup(() => marker.present);
    t.watch();
    t.timers.advance(10 * TIME_SYNC_POLL_MS);
    expect(t.timeSync.isSynced()).toBe(false);
    expect(t.synced).toEqual([]);

    marker.present = true;
    // A stored value: the port does not read the marker between two polls.
    expect(t.timeSync.isSynced()).toBe(false);
    t.timers.advance(TIME_SYNC_POLL_MS);
    expect(t.timeSync.isSynced()).toBe(true);
    expect(t.synced).toEqual([true]);
    // No more polls after the sync, and the value stays when the marker goes.
    expect(t.timers.pending()).toBe(0);
    marker.present = false;
    t.timers.advance(10 * TIME_SYNC_POLL_MS);
    expect(t.timeSync.isSynced()).toBe(true);
    expect(t.synced).toEqual([true]);
  });

  it('a clock that was synced before the start is synced at once, with no event and no poll', () => {
    const t = setup(() => true);
    expect(t.timeSync.isSynced()).toBe(true);
    t.watch();
    expect(t.timers.pending()).toBe(0);
    t.timers.advance(10 * TIME_SYNC_POLL_MS);
    expect(t.synced).toEqual([]);
  });

  it('the stop function ends the polls: no event after the stop', () => {
    const marker = { present: false };
    const t = setup(() => marker.present);
    const stop = t.watch();
    t.timers.advance(TIME_SYNC_POLL_MS);
    stop();
    marker.present = true;
    t.timers.advance(10 * TIME_SYNC_POLL_MS);
    expect(t.timers.pending()).toBe(0);
    expect(t.synced).toEqual([]);
    expect(t.timeSync.isSynced()).toBe(false);
  });

  it('a marker that cannot be read counts as not synced, with one warning, and the polls go on', () => {
    const marker = { error: true };
    const t = setup(() => {
      if (marker.error) throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      return true;
    });
    t.watch();
    t.timers.advance(5 * TIME_SYNC_POLL_MS);
    expect(t.timeSync.isSynced()).toBe(false);
    expect(t.warnings).toHaveLength(1);
    expect(t.warnings[0]).toContain('/run/systemd/timesync/synchronized');

    marker.error = false;
    t.timers.advance(TIME_SYNC_POLL_MS);
    expect(t.synced).toEqual([true]);
    expect(t.warnings).toHaveLength(1);
  });

  it('a sync between the creation and watch() is seen at once: synced and onSynced without a poll', () => {
    const marker = { present: false };
    const t = setup(() => marker.present);
    marker.present = true;
    expect(t.timeSync.isSynced()).toBe(false);
    t.watch();
    expect(t.timeSync.isSynced()).toBe(true);
    expect(t.synced).toEqual([true]);
    expect(t.timers.pending()).toBe(0);
  });

  it('an error of the read at creation that is gone at watch() gives no warning', () => {
    const marker = { error: true };
    const t = setup(() => {
      if (marker.error) throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      return false;
    });
    marker.error = false;
    t.watch();
    t.timers.advance(5 * TIME_SYNC_POLL_MS);
    expect(t.warnings).toEqual([]);
  });

  it('warns one time when there is no sync after the wait (no systemd-timesyncd, no network)', () => {
    const t = setup(() => false);
    t.watch();
    t.timers.advance(TIME_SYNC_WARN_AFTER_MS - TIME_SYNC_POLL_MS);
    expect(t.warnings).toEqual([]);
    t.timers.advance(TIME_SYNC_POLL_MS);
    expect(t.warnings).toHaveLength(1);
    expect(t.warnings[0]).toContain('systemd-timesyncd');
    t.timers.advance(TIME_SYNC_WARN_AFTER_MS);
    expect(t.warnings).toHaveLength(1);
  });

  it('rejects a poll interval that is not a positive number', () => {
    expect(() => createSystemdTimeSync({ markerPresent: () => false, pollMs: 0 })).toThrow(RangeError);
  });
});

describe('markerPresentAt', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await nodeFs.mkdtemp(join(tmpdir(), 'timesync-'));
  });
  afterEach(async () => {
    await nodeFs.rm(dir, { recursive: true, force: true });
  });

  it('is false while the file is not there and true after systemd-timesyncd makes it (an empty file)', async () => {
    const marker = join(dir, 'synchronized');
    const present = markerPresentAt(marker);
    expect(present()).toBe(false);
    await nodeFs.writeFile(marker, '');
    expect(present()).toBe(true);
  });

  it('throws for an error that is not "no such file" (here: a path through a file)', async () => {
    const file = join(dir, 'file');
    await nodeFs.writeFile(file, '');
    expect(() => markerPresentAt(join(file, 'synchronized'))()).toThrow();
  });
});
