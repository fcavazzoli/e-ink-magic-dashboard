import { execFile } from 'node:child_process';

import type { Timers } from '@magicdashboard/sdk/provider';

/**
 * The systemd watchdog ping of card 2.2 [PROPOSED, ADR-0018, row "systemd watchdog"]: the fixed
 * program `systemd-notify WATCHDOG=1` through `execFile` (no shell, no native module, AGENTS.md
 * rules 10 and 11). The unit has `NotifyAccess=all`, because the message comes from the child
 * process, not from the main process. `systemd-notify` waits until systemd has read the message
 * (it does not use `--no-block`), so systemd can still find the unit of the child.
 *
 * The ping shows that the event loop of the server runs: a server whose event loop stops (a
 * blocked loop, a stopped process) does not ping, and systemd kills and restarts it after
 * `WatchdogSec`.
 */
export const SYSTEMD_NOTIFY_PATH = '/usr/bin/systemd-notify';

/** Defaults [PROPOSED, ADR-0018, row "systemd watchdog"]. */
export const SYSTEMD_WATCHDOG_DEFAULTS = Object.freeze({
  /** The ping interval is this part of `WatchdogSec` (`WATCHDOG_USEC`), as sd_watchdog_enabled(3) recommends. */
  intervalFraction: 0.5,
  /** The limit of one `systemd-notify` run; then it is killed and the next ping runs at its time. */
  notifyTimeoutMs: 10_000,
});

/** Sends one state to systemd (`WATCHDOG=1`). Rejects if the message did not go. */
export type Notify = (state: string) => Promise<void>;

/** The reason that the watchdog does not ping: the server does not run under a systemd watchdog. */
export type WatchdogDisabledReason = 'no-notify-socket' | 'no-watchdog' | 'invalid-watchdog-usec' | 'other-pid';

export type SystemdWatchdog =
  | { readonly enabled: true; readonly intervalMs: number; stop(): void }
  | { readonly enabled: false; readonly reason: WatchdogDisabledReason; stop(): void };

export type StartSystemdWatchdogOptions = {
  /** The environment of the process: systemd sets `NOTIFY_SOCKET`, `WATCHDOG_USEC` and `WATCHDOG_PID`. */
  env: Readonly<Record<string, string | undefined>>;
  /** The pid of this process (`WATCHDOG_PID` names the process that must ping). */
  pid: number;
  timers: Timers;
  /** Default: `execFile` of `/usr/bin/systemd-notify` with only `NOTIFY_SOCKET` in its environment. */
  notify?: Notify;
  /** One line when the pings start to fail (also the first ping), and one when a ping works again. */
  report: (line: string) => void;
};

/** `execFile` of the fixed `systemd-notify` (`program` only for tests), with only `NOTIFY_SOCKET` in its environment. */
export const systemdNotify =
  (notifySocket: string, timeoutMs: number = SYSTEMD_WATCHDOG_DEFAULTS.notifyTimeoutMs, program: string = SYSTEMD_NOTIFY_PATH): Notify =>
  (state) =>
    new Promise((resolve, reject) => {
      execFile(program, [state], { env: { NOTIFY_SOCKET: notifySocket }, timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true }, (error, _stdout, stderr) => {
        if (error === null) resolve();
        else reject(new Error(`${program} ${state} failed: ${error.message}${stderr.trim() === '' ? '' : ` (${stderr.trim()})`}`, { cause: error }));
      });
    });

const disabled = (reason: WatchdogDisabledReason): SystemdWatchdog => ({ enabled: false, reason, stop: () => undefined });

/**
 * Starts the watchdog ping when systemd asks for it (`NOTIFY_SOCKET`, `WATCHDOG_USEC` and, if set,
 * `WATCHDOG_PID` equal to this pid), else does nothing (development, tests, `pnpm dev:server`).
 * The first ping goes at once, then one each `WATCHDOG_USEC × 0.5`. A ping that is still in
 * progress at the next time is not started again. `stop()` cancels the timer, so the process can
 * exit.
 */
export function startSystemdWatchdog(options: StartSystemdWatchdogOptions): SystemdWatchdog {
  const { env, timers, report } = options;
  const socket = env['NOTIFY_SOCKET'];
  if (socket === undefined || socket === '') return disabled('no-notify-socket');
  const usecText = env['WATCHDOG_USEC'];
  if (usecText === undefined || usecText === '') return disabled('no-watchdog');
  if (!/^[1-9][0-9]*$/.test(usecText)) return disabled('invalid-watchdog-usec');
  const pidText = env['WATCHDOG_PID'];
  if (pidText !== undefined && pidText !== '' && pidText !== String(options.pid)) return disabled('other-pid');

  const intervalMs = Math.max(1, Math.floor((Number(usecText) / 1000) * SYSTEMD_WATCHDOG_DEFAULTS.intervalFraction));
  const notify = options.notify ?? systemdNotify(socket);
  let cancel: (() => void) | undefined;
  let stopped = false;
  let inFlight = false;
  let failing = false;

  const ping = (): void => {
    if (stopped) return;
    cancel = timers.after(intervalMs, ping);
    if (inFlight) return;
    inFlight = true;
    notify('WATCHDOG=1').then(
      () => {
        inFlight = false;
        if (failing) report('systemd watchdog: the ping works again');
        failing = false;
      },
      (error: unknown) => {
        inFlight = false;
        if (!failing) report(`systemd watchdog: the ping failed: ${error instanceof Error ? error.message : String(error)}`);
        failing = true;
      },
    );
  };
  ping();

  return {
    enabled: true,
    intervalMs,
    stop() {
      stopped = true;
      cancel?.();
    },
  };
}
