// The files that go into the build container of the armv7 artifact, and its version [PROPOSED,
// ADR-0018, row "armv7 artifact"]. Separate from `armv7.ts`, so a test can use them with a
// different repository.

import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The tracked root folders that do not go into the build container. */
export const EXCLUDED_ROOTS: readonly string[] = ['docs', '.claude'];

/**
 * The tracked files of an excluded root folder that go in: the benchmark dashboard of card 1.40,
 * which the build puts in `examples/` of the artifact [PROPOSED, ADR-0018, row "Benchmark"].
 */
export const INCLUDED_FILES: readonly string[] = ['docs/examples/benchmark.json'];

/** The workspace folders: the `dist` of each package in them goes in (the host built it). */
const WORKSPACE_ROOTS: readonly string[] = ['apps', 'packages'];

const git = (repo: string, args: string[]): string => {
  const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error !== undefined) throw new Error(`git did not start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`git ${args[0] ?? ''} failed: ${result.stderr.trim()}`);
  return result.stdout;
};

const exists = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * The paths (relative to `repo`) to copy into the build container: each tracked file that is on
 * the disk, outside `EXCLUDED_ROOTS` (or in `INCLUDED_FILES`), plus the `dist` folder of each workspace package.
 * Untracked and ignored files (a local `.env`, an uncommitted module) never go in.
 */
export const stagePaths = (repo: string): string[] => {
  const tracked = git(repo, ['ls-files', '-z', '--cached'])
    .split('\0')
    .filter((path) => path !== '')
    .filter((path) => INCLUDED_FILES.includes(path) || !EXCLUDED_ROOTS.some((root) => path.startsWith(`${root}/`)))
    .filter((path) => exists(join(repo, path)));
  const dists = WORKSPACE_ROOTS.flatMap((root) =>
    existsSync(join(repo, root))
      ? readdirSync(join(repo, root), { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && existsSync(join(repo, root, entry.name, 'dist')))
          .map((entry) => `${root}/${entry.name}/dist`)
      : [],
  );
  return [...new Set([...tracked, ...dists])].sort();
};

/**
 * True when the artifact can be different from the commit: a tracked file has changes, or a
 * workspace folder has an untracked file that is not ignored (the host `dist` can contain it).
 */
export const isDirty = (repo: string): boolean =>
  git(repo, ['status', '--porcelain', '--untracked-files=no']).trim() !== '' ||
  git(repo, ['ls-files', '--others', '--exclude-standard', '--', ...WORKSPACE_ROOTS]).trim() !== '';

/**
 * The version of the artifact [PROPOSED, ADR-0018]: `<version of apps/server>-<short commit>`,
 * plus `-dirty` (see `isDirty`). No tag exists yet (ADR-0013 open items).
 */
export const artifactVersion = (repo: string): string => {
  const serverVersion = (JSON.parse(readFileSync(join(repo, 'apps/server/package.json'), 'utf8')) as { version: string }).version;
  const commit = git(repo, ['rev-parse', '--short=12', 'HEAD']).trim();
  return `${serverVersion}-${commit}${isDirty(repo) ? '-dirty' : ''}`;
};
