import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createFakeClock } from '../clock/fake-clock.js';
import { createFakeTimers } from '../clock/fake-timers.js';
import { startSystemdWatchdog, systemdNotify, type Notify } from './systemd-watchdog.js';

// Card 2.2: the server pings the systemd watchdog while its event loop runs. The time is the
// fake monotonic time; `notify` is a fake `systemd-notify` that the test controls.

const S = 1000;
const PID = 4242;
const systemdEnv = { NOTIFY_SOCKET: '/run/systemd/notify', WATCHDOG_USEC: '60000000', WATCHDOG_PID: String(PID) };

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A fake `systemd-notify`: each call is recorded at its monotonic time; `hold()` keeps the next calls in progress. */
const fakeNotify = (now: () => number) => {
  const calls: { state: string; at: number }[] = [];
  let mode: 'ok' | 'fail' | 'hold' = 'ok';
  const held: (() => void)[] = [];
  const notify: Notify = (state) => {
    calls.push({ state, at: now() });
    if (mode === 'fail') return Promise.reject(new Error('Connection refused'));
    if (mode === 'hold') return new Promise<void>((resolve) => void held.push(resolve));
    return Promise.resolve();
  };
  return {
    notify,
    calls,
    set: (next: typeof mode) => void (mode = next),
    release: () => held.splice(0).forEach((resolve) => resolve()),
  };
};

const harness = (env: Record<string, string | undefined> = systemdEnv) => {
  const clock = createFakeClock();
  const timers = createFakeTimers(clock);
  const fake = fakeNotify(() => clock.monotonicNow());
  const reports: string[] = [];
  const watchdog = startSystemdWatchdog({ env, pid: PID, timers, notify: fake.notify, report: (line) => void reports.push(line) });
  const advance = async (ms: number) => {
    for (let done = 0; done < ms; done += S) {
      timers.advance(Math.min(S, ms - done));
      await tick();
    }
  };
  return { clock, timers, fake, reports, watchdog, advance };
};

describe('the systemd watchdog ping (card 2.2)', () => {
  it('under systemd with WatchdogSec=60s, it pings WATCHDOG=1 at once and then every 30 s', async () => {
    const h = harness();
    expect(h.watchdog).toMatchObject({ enabled: true, intervalMs: 30 * S });
    await h.advance(95 * S);
    expect(h.fake.calls.map((call) => call.state)).toEqual(['WATCHDOG=1', 'WATCHDOG=1', 'WATCHDOG=1', 'WATCHDOG=1']);
    expect(h.fake.calls.map((call) => call.at)).toEqual([0, 30 * S, 60 * S, 90 * S]);
    expect(h.reports).toEqual([]);
    h.watchdog.stop();
  });

  it('after stop(), it never pings again and leaves no timer, so the process can exit', async () => {
    const h = harness();
    await h.advance(31 * S);
    h.watchdog.stop();
    const count = h.fake.calls.length;
    await h.advance(300 * S);
    expect(h.fake.calls.length).toBe(count);
    expect(h.timers.pending()).toBe(0);
  });

  it('without systemd (development, tests) or with a watchdog for another process, it does nothing', async () => {
    for (const [env, reason] of [
      [{}, 'no-notify-socket'],
      [{ NOTIFY_SOCKET: '/run/systemd/notify' }, 'no-watchdog'],
      [{ ...systemdEnv, WATCHDOG_USEC: '60s' }, 'invalid-watchdog-usec'],
      [{ ...systemdEnv, WATCHDOG_USEC: '0' }, 'invalid-watchdog-usec'],
      [{ ...systemdEnv, WATCHDOG_PID: '1' }, 'other-pid'],
    ] as const) {
      const h = harness(env);
      expect(h.watchdog).toMatchObject({ enabled: false, reason });
      await h.advance(120 * S);
      expect(h.fake.calls).toEqual([]);
      expect(h.timers.pending()).toBe(0);
    }
  });

  it('without WATCHDOG_PID (an older systemd), it pings', () => {
    const h = harness({ NOTIFY_SOCKET: '/run/systemd/notify', WATCHDOG_USEC: '20000000' });
    expect(h.watchdog).toMatchObject({ enabled: true, intervalMs: 10 * S });
    expect(h.fake.calls).toHaveLength(1);
    h.watchdog.stop();
  });

  it('a slow systemd-notify does not pile up: no second run starts while one is in progress, and the pings go on after it ends', async () => {
    const h = harness();
    // The first ping (at 0) ended; the ping at 30 s stays in progress, so 60 s and 90 s start nothing.
    h.fake.set('hold');
    await h.advance(95 * S);
    expect(h.fake.calls.map((call) => call.at)).toEqual([0, 30 * S]);
    h.fake.set('ok');
    h.fake.release();
    await tick();
    await h.advance(30 * S);
    expect(h.fake.calls.map((call) => call.at)).toEqual([0, 30 * S, 120 * S]);
    h.watchdog.stop();
  });

  it('a failed ping does not stop the server or the pings: one line when the pings start to fail, one when they work again', async () => {
    const h = harness();
    h.fake.set('fail');
    await h.advance(1 * S);
    await h.advance(60 * S);
    expect(h.fake.calls).toHaveLength(3);
    expect(h.reports).toEqual(['systemd watchdog: the ping failed: Connection refused']);
    h.fake.set('ok');
    await h.advance(30 * S);
    expect(h.reports).toEqual(['systemd watchdog: the ping failed: Connection refused', 'systemd watchdog: the ping works again']);
    expect(h.fake.calls).toHaveLength(4);
    h.watchdog.stop();
  });
});

describe('systemdNotify', () => {
  it('runs the program with the state as its only argument and only NOTIFY_SOCKET in its environment', async () => {
    // A stand-in for /usr/bin/systemd-notify: the real path is fixed, so the test checks the
    // runner through a script at a temporary path with the same call.
    const dir = await mkdtemp(join(tmpdir(), 'systemd-notify-'));
    try {
      const out = join(dir, 'out.txt');
      const script = join(dir, 'systemd-notify');
      await writeFile(script, `#!/bin/sh\nprintf '%s|%s|%s\\n' "$*" "$NOTIFY_SOCKET" "\${HOME-unset}" > '${out}'\n`);
      await chmod(script, 0o755);
      await systemdNotify('/run/systemd/notify', 5 * S, script)('WATCHDOG=1');
      // HOME of the test process does not pass: the environment has only NOTIFY_SOCKET.
      expect((await readFile(out, 'utf8')).trim()).toBe('WATCHDOG=1|/run/systemd/notify|unset');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects with the reason when the program fails', async () => {
    await expect(systemdNotify('/run/systemd/notify', 5 * S, '/nonexistent/systemd-notify')('WATCHDOG=1')).rejects.toThrow(/WATCHDOG=1 failed/);
  });
});
