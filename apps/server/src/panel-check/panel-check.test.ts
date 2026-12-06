import { describe, expect, it } from 'vitest';

import type { DisplayAdapter } from '@magicdashboard/display';
import { packNibbles } from '@magicdashboard/display';
import type { PresentRequest } from '@magicdashboard/types';

import type { LastRefresh } from '../store/repositories.js';
import { runPanelCheck, testPattern, type PanelCheckDeps } from './panel-check.js';

const S = 1000;

/** A clock at `now` (monotonic ms) that advances by `presentMs` during a present. */
const setup = (options: { saved?: LastRefresh | null; now?: number; presentFails?: Error; sleepFails?: Error; lockFails?: Error; initializeFails?: Error; readFails?: Error; saveFails?: { call: number; error: Error }; args?: string[] } = {}) => {
  let now = options.now ?? 1_000 * S;
  const steps: string[] = [];
  const presented: PresentRequest[] = [];
  let saved: LastRefresh | null = options.saved ?? null;
  const lines: string[] = [];
  /** The saved record at the moment of each present. */
  const savedDuringPresent: (LastRefresh | null)[] = [];
  let saves = 0;
  const adapter: DisplayAdapter = {
    initialize: async () => {
      steps.push('initialize');
      if (options.initializeFails !== undefined) throw options.initializeFails;
    },
    present: async (req) => {
      steps.push('present');
      presented.push(req);
      savedDuringPresent.push(saved);
      now += 30_300;
      if (options.presentFails !== undefined) throw options.presentFails;
    },
    sleep: async () => {
      steps.push('sleep');
      if (options.sleepFails !== undefined) throw options.sleepFails;
    },
    dispose: async () => void steps.push('dispose'),
  };
  const createdWith: unknown[] = [];
  const deps: PanelCheckDeps = {
    args: options.args ?? [],
    clock: { bootId: () => 'boot-a', monotonicNow: () => now },
    lock: async () => {
      if (options.lockFails !== undefined) throw options.lockFails;
      steps.push('lock');
      return { release: async () => void steps.push('unlock') };
    },
    lastRefresh: {
      get: async () => {
        if (options.readFails !== undefined) throw options.readFails;
        return saved;
      },
      set: async (value) => {
        steps.push('save');
        saves += 1;
        if (options.saveFails?.call === saves) throw options.saveFails.error;
        saved = value;
      },
    },
    createAdapter: (args) => {
      createdWith.push(args);
      return adapter;
    },
    out: (line) => lines.push(line),
  };
  return { deps, steps, presented, lines, createdWith, savedDuringPresent, saved: () => saved };
};

describe('panel check', () => {
  it('presents the six-bar test frame once, sleeps, records the refresh for the server cooldown and prints the time', async () => {
    const t = setup();
    expect(await runPanelCheck(t.deps)).toBe(0);
    expect(t.steps).toEqual(['lock', 'initialize', 'save', 'present', 'save', 'sleep', 'dispose', 'unlock']);
    expect(t.presented[0]?.bytes).toEqual(packNibbles(testPattern()));
    expect(t.saved()).toEqual({ bootId: 'boot-a', endMono: 1_000 * S + 30_300 });
    expect(t.lines.at(-1)).toMatch(/OK\. The refresh took 30\.3 s/);
  });

  it('the test frame is six bars in the panel codes 0, 1, 2, 3, 5, 6', () => {
    const { indices } = testPattern();
    const row = [...indices.slice(0, 800)];
    expect([...new Set(row)]).toEqual([0, 1, 2, 3, 5, 6]);
    expect(row.filter((code) => code === 0)).toHaveLength(134);
  });

  it('refuses a refresh less than 180 s after the last refresh of the same boot, and touches nothing', async () => {
    const t = setup({ saved: { bootId: 'boot-a', endMono: 900 * S }, now: 1_000 * S });
    expect(await runPanelCheck(t.deps)).toBe(1);
    expect(t.steps).toEqual(['lock', 'unlock']);
    expect(t.lines.at(-1)).toMatch(/Try again in 80 s\. Nothing was sent to the panel/);
  });

  it('after a reboot, waits until the system is 180 s old (the start-up rule of the coordinator)', async () => {
    const early = setup({ saved: { bootId: 'boot-old', endMono: 5_000 * S }, now: 100 * S });
    expect(await runPanelCheck(early.deps)).toBe(1);
    expect(early.steps).not.toContain('present');

    const later = setup({ saved: { bootId: 'boot-old', endMono: 5_000 * S }, now: 180 * S });
    expect(await runPanelCheck(later.deps)).toBe(0);
  });

  it('presents 180 s after the last refresh of the same boot', async () => {
    const t = setup({ saved: { bootId: 'boot-a', endMono: 820 * S }, now: 1_000 * S });
    expect(await runPanelCheck(t.deps)).toBe(0);
  });

  it('a failed refresh: exit 1, the panel is still put to sleep, and the attempt counts for the cooldown', async () => {
    const t = setup({ presentFails: new Error('present: timeout: BUSY stayed low') });
    expect(await runPanelCheck(t.deps)).toBe(1);
    expect(t.steps).toEqual(['lock', 'initialize', 'save', 'present', 'save', 'sleep', 'dispose', 'unlock']);
    expect(t.saved()?.endMono).toBe(1_000 * S + 30_300);
    expect(t.lines.at(-1)).toMatch(/FAILED after 30\.3 s: present: timeout: BUSY stayed low/);
  });

  it('the attempt is recorded before the present, so a check killed during the refresh still blocks the next check for 180 s', async () => {
    const t = setup({ now: 1_000 * S });
    expect(await runPanelCheck(t.deps)).toBe(0);
    expect(t.savedDuringPresent).toEqual([{ bootId: 'boot-a', endMono: 1_000 * S }]);

    // A second check that sees only the start record (the first was killed) 100 s later is refused.
    const next = setup({ saved: { bootId: 'boot-a', endMono: 1_000 * S }, now: 1_100 * S });
    expect(await runPanelCheck(next.deps)).toBe(1);
    expect(next.steps).not.toContain('present');
  });

  it('the start record cannot be saved: nothing is presented, exit 1, the lock released', async () => {
    const t = setup({ saveFails: { call: 1, error: new Error('EACCES: permission denied') } });
    expect(await runPanelCheck(t.deps)).toBe(1);
    expect(t.steps).toEqual(['lock', 'initialize', 'save', 'dispose', 'unlock']);
    expect(t.lines.at(-1)).toMatch(/cannot save the last refresh for the server: EACCES: permission denied\. Nothing was sent to the panel/);
  });

  it('the end record cannot be saved (disk full): the panel is still put to sleep, the error is reported, exit 1', async () => {
    const t = setup({ saveFails: { call: 2, error: new Error('ENOSPC: no space left on device') } });
    expect(await runPanelCheck(t.deps)).toBe(1);
    expect(t.steps).toEqual(['lock', 'initialize', 'save', 'present', 'save', 'sleep', 'dispose', 'unlock']);
    expect(t.saved()).toEqual({ bootId: 'boot-a', endMono: 1_000 * S });
    expect(t.lines.join('\n')).toMatch(/end of the refresh was not saved .*ENOSPC/);
  });

  it('a sleep that could not cut PWR is reported with exit 1', async () => {
    const t = setup({ sleepFails: new Error('power-off: PWR could not be cut') });
    expect(await runPanelCheck(t.deps)).toBe(1);
    expect(t.lines.at(-1)).toMatch(/PWR could not be cut/);
  });

  it('a missing device or interpreter: one clear line, nothing presented or saved, the lock released', async () => {
    const t = setup({ initializeFails: new Error('HAT (E) adapter: missing /dev/spidev0.0') });
    expect(await runPanelCheck(t.deps)).toBe(1);
    expect(t.steps).toEqual(['lock', 'initialize', 'unlock']);
    expect(t.lines.at(-1)).toBe('panel-check: HAT (E) adapter: missing /dev/spidev0.0. Nothing was sent to the panel.');
  });

  it('a last-refresh file that cannot be read: nothing is presented (the 180 s rule cannot be checked)', async () => {
    const t = setup({ readFails: new Error('Unexpected token') });
    expect(await runPanelCheck(t.deps)).toBe(1);
    expect(t.steps).toEqual(['lock', 'unlock']);
  });

  it('does not run while the server holds the SPI lock', async () => {
    const t = setup({ lockFails: new Error('Another server process (pid 42) holds the display lock') });
    expect(await runPanelCheck(t.deps)).toBe(1);
    expect(t.steps).toEqual([]);
    expect(t.lines).toEqual(['panel-check: Another server process (pid 42) holds the display lock']);
  });

  it('passes --fast and --python to the adapter, and refuses an unknown argument without the lock', async () => {
    const t = setup({ args: ['--fast', '--python', '/usr/local/bin/python3'] });
    await runPanelCheck(t.deps);
    expect(t.createdWith).toEqual([{ fast: true, python: '/usr/local/bin/python3' }]);

    for (const args of [['--force'], ['--python', 'python3'], ['--python']]) {
      const bad = setup({ args });
      expect(await runPanelCheck(bad.deps)).toBe(2);
      expect(bad.steps).toEqual([]);
    }
  });
});
