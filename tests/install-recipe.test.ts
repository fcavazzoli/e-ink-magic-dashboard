import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { HAT_E_DEFAULTS } from '../packages/display/src/adapters/hat-e/index.ts';
import { hatERefreshPolicy } from '../packages/display/src/index.ts';

// Card 1.41: `infra/update/update.sh` and the unit `infra/systemd/magicdashboard.service` must
// agree on the paths, the user and the Node binary: update.sh switches `current` and makes the
// user and the lock folder that the unit uses. `pnpm install:check` proves the whole flow in a
// container; this test finds a disagreement without Docker [PROPOSED, ADR-0018, rows
// "Installation layout" and "systemd unit"].

const repoRoot = join(import.meta.dirname, '..');
const updateScript = join(repoRoot, 'infra/update/update.sh');
const script = readFileSync(updateScript, 'utf8');
const unit = readFileSync(join(repoRoot, 'infra/systemd/magicdashboard.service'), 'utf8');

const variable = (name: string): string => {
  const value = new RegExp(`^${name}=(\\S+)$`, 'm').exec(script)?.[1];
  if (value === undefined) throw new Error(`update.sh does not set ${name}`);
  return value;
};
const directive = (name: string): string => {
  const value = new RegExp(`^${name}=(.+)$`, 'm').exec(unit)?.[1];
  if (value === undefined) throw new Error(`the unit has no ${name}=`);
  return value;
};

describe('update.sh and the systemd unit', () => {
  it('update.sh is valid POSIX sh (dash on the Pi, when dash is installed here)', () => {
    for (const shell of ['sh', 'dash']) {
      const result = spawnSync(shell, ['-n', updateScript], { encoding: 'utf8' });
      if (shell === 'dash' && result.error !== undefined) continue;
      expect(result.status, `${shell} -n: ${result.stderr}`).toBe(0);
    }
  });

  it('the unit starts the release that update.sh points current to, with the Node that update.sh checks', () => {
    const prefix = variable('PREFIX');
    expect(directive('WorkingDirectory')).toBe(`${prefix}/current`);
    expect(directive('ExecStart')).toBe(`${variable('NODE')} ${prefix}/current/app/dist/main.js`);
  });

  it('the unit runs as the unprivileged user that update.sh makes, in production mode', () => {
    expect(directive('User')).toBe(variable('SERVICE_USER'));
    expect(directive('User')).not.toBe('root');
    expect(variable('SERVICE_GROUPS')).toBe('spi,gpio');
    expect(directive('Environment')).toBe('NODE_ENV=production');
  });

  it('the lock folder that update.sh makes for the migration is the RuntimeDirectory of the unit', () => {
    expect(variable('LOCK_DIR')).toBe(`/run/${directive('RuntimeDirectory')}`);
  });

  it('the unit is enabled for the normal boot', () => {
    expect(directive('WantedBy')).toBe('multi-user.target');
  });

  // Card 2.2 [PROPOSED, ADR-0018, row "systemd restart and limits"].
  it('a stop never kills the helper of a refresh: SIGTERM goes only to the server, and the stop limit is longer than the worst present and power-off of the helper', () => {
    expect(directive('KillMode')).toBe('mixed');
    const stopLimitS = Number(/^(\d+)s$/.exec(directive('TimeoutStopSec'))?.[1]);
    const worstPresentMs = HAT_E_DEFAULTS.timeoutMs + HAT_E_DEFAULTS.startupMarginMs + HAT_E_DEFAULTS.killGraceMs;
    const worstPowerOffMs = HAT_E_DEFAULTS.powerOffTimeoutMs + HAT_E_DEFAULTS.killGraceMs;
    // A render in progress at the SIGTERM and the other stop steps [PROPOSED]: no benchmark on the Pi 2 yet (card 1.40).
    const renderAndStopStepsMs = 60_000;
    expect(stopLimitS * 1000).toBeGreaterThan(worstPresentMs + worstPowerOffMs + renderAndStopStepsMs);
  });

  it('a restart after a kill during a refresh keeps the 180 s of the panel: the restart delay is the minimum refresh interval or more', () => {
    const restartS = Number(/^(\d+)s$/.exec(directive('RestartSec'))?.[1]);
    expect(restartS * 1000).toBeGreaterThanOrEqual(hatERefreshPolicy.minIntervalMs);
  });

  it('the watchdog ping of the server can reach systemd: Type=simple with NotifyAccess=all (the ping comes from a child process)', () => {
    expect(directive('Type')).toBe('simple');
    expect(directive('NotifyAccess')).toBe('all');
    expect(directive('WatchdogSec')).toMatch(/^\d+s$/);
    expect(directive('Restart')).toBe('always');
  });

  it('the release has the journald drop-in that update.sh installs', () => {
    expect(variable('JOURNALD_DROPIN')).toBe('/etc/systemd/journald.conf.d/magicdashboard.conf');
    expect(readFileSync(join(repoRoot, 'infra/journald/magicdashboard.conf'), 'utf8')).toMatch(/^\[Journal\]\nSystemMaxUse=\S+\n/m);
  });
});
