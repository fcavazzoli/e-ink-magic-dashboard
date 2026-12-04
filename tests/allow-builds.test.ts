import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Card 1.1 / ADR-0001: a dependency with an install script that is not in `allowBuilds`
// of pnpm-workspace.yaml does not run it. The test uses the real pnpm-workspace.yaml of
// the repo in a temporary workspace, with a local dependency that has a postinstall script.
// It needs no network: the dependency is a local folder and pnpm runs offline.

const repoRoot = join(import.meta.dirname, '..');
const workspaceYaml = readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8');

// pnpm sets npm_execpath to its own entry point when it runs this test script. It is a JS
// file for the npm-installed pnpm, and a native executable for the standalone pnpm (@pnpm/exe).
const pnpmEntry = process.env['npm_execpath'];

// The offline install with a fresh store can take more than the default 5 s of Vitest.
const installTimeoutMs = 60_000;
const testTimeoutMs = 90_000;

const dependencyName = 'install-script-probe';
const dependencySpec = `${dependencyName}@file:vendor/${dependencyName}`;

let fixture: string;

function writeFixture(extraAllowBuilds: string | null): void {
  const dependencyDir = join(fixture, 'vendor', dependencyName);
  mkdirSync(dependencyDir, { recursive: true });
  writeFileSync(
    join(dependencyDir, 'package.json'),
    JSON.stringify({
      name: dependencyName,
      version: '1.0.0',
      scripts: {
        postinstall: `node -e "require('node:fs').writeFileSync(process.argv[1], 'ran')" ${JSON.stringify(join(fixture, 'MARKER'))}`,
      },
    }),
  );

  const appDir = join(fixture, 'packages', 'app');
  mkdirSync(appDir, { recursive: true });
  writeFileSync(
    join(appDir, 'package.json'),
    JSON.stringify({
      name: 'app',
      private: true,
      dependencies: { [dependencyName]: `file:../../vendor/${dependencyName}` },
    }),
  );

  // No `packageManager` field: pnpm must not try to download itself (no network).
  writeFileSync(join(fixture, 'package.json'), JSON.stringify({ name: 'fixture', private: true }));

  let yaml = workspaceYaml;
  if (extraAllowBuilds !== null) {
    // Replace the list of the repo with a list that contains only the probe.
    yaml = yaml.replace(/^allowBuilds:.*$/m, `allowBuilds:\n  "${extraAllowBuilds}": true`);
  }
  writeFileSync(join(fixture, 'pnpm-workspace.yaml'), yaml);
}

function pnpmInstall(): { status: number | null; output: string } {
  if (pnpmEntry === undefined) {
    throw new Error('npm_execpath is not set: run this test through pnpm (pnpm turbo test)');
  }
  const args = ['install', '--offline', `--store-dir=${join(fixture, '.store')}`];
  // Node runs a JS entry. A native entry runs directly.
  const isJsEntry = /\.[cm]?js$/.test(pnpmEntry);
  const command = isJsEntry ? process.execPath : pnpmEntry;
  const commandArgs = isJsEntry ? [pnpmEntry, ...args] : args;
  const result = spawnSync(command, commandArgs, {
    cwd: fixture,
    encoding: 'utf8',
    env: { ...process.env, npm_config_update_notifier: 'false' },
    timeout: installTimeoutMs,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe('install scripts of dependencies (allowBuilds)', () => {
  beforeEach(() => {
    fixture = mkdtempSync(join(tmpdir(), 'allow-builds-'));
  });

  afterEach(() => {
    rmSync(fixture, { recursive: true, force: true });
  });

  it('does not run the install script of a dependency that is not in allowBuilds', () => {
    writeFixture(null);

    const result = pnpmInstall();

    expect(existsSync(join(fixture, 'MARKER'))).toBe(false);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('ERR_PNPM_IGNORED_BUILDS');
  }, testTimeoutMs);

  it('runs the install script of a dependency that allowBuilds enables (control)', () => {
    writeFixture(dependencySpec);

    const result = pnpmInstall();

    expect(result.status, result.output).toBe(0);
    expect(existsSync(join(fixture, 'MARKER'))).toBe(true);
  }, testTimeoutMs);
});
