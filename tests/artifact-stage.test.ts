import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { artifactVersion, stagePaths } from '../tools/artifact/stage.ts';

// Card 1.39: the build container of the armv7 artifact gets only the tracked files and the
// `dist` folders, and the artifact name says `-dirty` when it can be different from its commit
// [PROPOSED, ADR-0018, row "armv7 artifact"].

let repo: string;

const write = (path: string, content = 'x'): void => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
};

const git = (...args: string[]): string => {
  const result = spawnSync('git', ['-C', repo, '-c', 'commit.gpgsign=false', '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
};

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'artifact-stage-'));
  git('init', '--quiet');
  write('.gitignore', 'dist/\n.env\n');
  write('package.json', '{}');
  write('apps/server/package.json', '{"version":"1.2.3"}');
  write('apps/server/src/main.ts');
  write('packages/widgets/src/clock/docs/notes.svg');
  write('packages/widgets/src/clock/artifacts/icon.svg');
  write('docs/rfp.md');
  write('docs/examples/benchmark.json', '{}');
  write('docs/examples/other.json', '{}');
  write('.claude/settings.json');
  git('add', '.');
  git('commit', '--quiet', '-m', 'init');
  write('apps/server/dist/main.js');
  write('packages/widgets/dist/index.js');
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe('stagePaths', () => {
  it('gives the tracked files and the dist folders, without the excluded root folders except the benchmark dashboard', () => {
    expect(stagePaths(repo)).toEqual([
      '.gitignore',
      'apps/server/dist',
      'apps/server/package.json',
      'apps/server/src/main.ts',
      'docs/examples/benchmark.json',
      'package.json',
      'packages/widgets/dist',
      'packages/widgets/src/clock/artifacts/icon.svg',
      'packages/widgets/src/clock/docs/notes.svg',
    ]);
  });

  it('does not give an untracked or an ignored file', () => {
    write('packages/providers/.env', 'TOKEN=secret');
    write('apps/server/src/uncommitted.ts');
    const paths = stagePaths(repo);
    expect(paths).not.toContain('packages/providers/.env');
    expect(paths).not.toContain('apps/server/src/uncommitted.ts');
  });

  it('does not give a tracked file that was removed from the disk', () => {
    rmSync(join(repo, 'apps/server/src/main.ts'));
    expect(stagePaths(repo)).not.toContain('apps/server/src/main.ts');
  });
});

describe('artifactVersion', () => {
  const commit = (): string => git('rev-parse', '--short=12', 'HEAD');

  it('is the server version and the commit when the tree is clean', () => {
    expect(artifactVersion(repo)).toBe(`1.2.3-${commit()}`);
  });

  it('ends in -dirty when a tracked file has changes', () => {
    write('apps/server/src/main.ts', 'changed');
    expect(artifactVersion(repo)).toBe(`1.2.3-${commit()}-dirty`);
  });

  it('ends in -dirty when a workspace folder has an untracked file', () => {
    write('apps/server/src/uncommitted.ts');
    expect(artifactVersion(repo)).toBe(`1.2.3-${commit()}-dirty`);
  });

  it('is clean with an untracked file outside the workspace folders or an ignored file', () => {
    write('docs/research/draft.md');
    write('packages/providers/.env', 'TOKEN=secret');
    expect(artifactVersion(repo)).toBe(`1.2.3-${commit()}`);
  });
});
