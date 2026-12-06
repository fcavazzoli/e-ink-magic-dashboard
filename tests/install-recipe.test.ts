import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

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
});
