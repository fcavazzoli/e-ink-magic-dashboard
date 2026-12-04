// License check of the asset files (card 1.2, run locally until CI exists) [PROPOSED, ADR-0018].
//
// Each `assets/` folder under `apps/` and `packages/` (also `packages/fonts/assets/` and
// `packages/widgets/src/<id>/assets/`) has a `licenses.json`. It has one entry for each file
// of the folder (subfolders included), with the path from the folder as the key:
//
//   { "<file>": { "spdx": "OFL-1.1", "origin": "<where the file comes from>", "license": "<license file>" } }
//
// `spdx` is a valid SPDX license expression (`spdx-expression-parse`). `license` is the path
// of the license text in the same folder: one of the files of the folder (so it also has its
// own entry), not `licenses.json`. A font file in `packages/fonts` must be in
// `packages/fonts/assets/`.
//
//   pnpm licenses:check   (also runs in `pnpm turbo test`, tests/licenses.test.ts)

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import parseSpdx from 'spdx-expression-parse';

export const manifestName = 'licenses.json';

const skippedFolders = new Set(['node_modules', 'dist', 'coverage']);
const fontExtensions = /\.(ttf|otf|woff2?)$/i;

function isSpdxExpression(value: string): boolean {
  try {
    parseSpdx(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * The files under `dir`, as paths from `dir` with `/`. Skips `.DS_Store`. With `skipBuildOutput`,
 * also skips build output and dot folders (an `assets/` folder skips nothing else: each of its
 * files needs an entry).
 */
function filesIn(dir: string, skipBuildOutput: boolean): string[] {
  const result: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!skipBuildOutput || (!skippedFolders.has(entry.name) && !entry.name.startsWith('.'))) walk(path);
      } else if (entry.name !== '.DS_Store') {
        result.push(relative(dir, path).split(sep).join('/'));
      }
    }
  };
  walk(dir);
  return result.sort();
}

/** The `assets/` folders under `dir`. An `assets/` folder inside an `assets/` folder is part of it. */
function assetFolders(dir: string): string[] {
  const result: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (!entry.isDirectory() || skippedFolders.has(entry.name) || entry.name.startsWith('.')) continue;
      const path = join(current, entry.name);
      if (entry.name === 'assets') result.push(path);
      else walk(path);
    }
  };
  if (existsSync(dir)) walk(dir);
  return result.sort();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkFolder(folder: string, name: string): string[] {
  const files = filesIn(folder, false).filter((file) => file !== manifestName);
  const manifestPath = join(folder, manifestName);
  if (!existsSync(manifestPath)) {
    return files.length === 0 ? [] : [`${name}: no ${manifestName} for ${files.length} file(s)`];
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    return [`${name}/${manifestName}: not valid JSON (${(error as Error).message})`];
  }
  if (!isRecord(manifest)) return [`${name}/${manifestName}: must be an object with one entry for each file`];

  const problems: string[] = [];
  for (const file of files) {
    if (!Object.hasOwn(manifest, file)) problems.push(`${name}/${file}: no entry in ${manifestName}`);
  }
  for (const [file, entry] of Object.entries(manifest)) {
    const where = `${name}/${manifestName} "${file}"`;
    if (!files.includes(file)) problems.push(`${where}: the file does not exist`);
    if (!isRecord(entry)) {
      problems.push(`${where}: the entry must be an object with spdx, origin and license`);
      continue;
    }
    const { spdx, origin, license } = entry;
    if (typeof spdx !== 'string' || !isSpdxExpression(spdx)) problems.push(`${where}: "spdx" must be an SPDX license expression`);
    if (typeof origin !== 'string' || origin.trim() === '') problems.push(`${where}: "origin" must say where the file comes from`);
    if (typeof license !== 'string' || license.trim() === '') {
      problems.push(`${where}: "license" must name the license file in the folder`);
    } else if (license === manifestName) {
      problems.push(`${where}: "license" must name a license file, not ${manifestName}`);
    } else if (!files.includes(license)) {
      problems.push(`${where}: the license file "${license}" is missing`);
    }
  }
  return problems;
}

/** Returns one message for each problem. An empty list means that the check passes. */
export function checkLicenses(repoRoot: string): string[] {
  const problems: string[] = [];
  const folders = ['apps', 'packages'].flatMap((top) => assetFolders(join(repoRoot, top)));
  for (const folder of folders) {
    problems.push(...checkFolder(folder, relative(repoRoot, folder).split(sep).join('/')));
  }
  const fontsPackage = join(repoRoot, 'packages/fonts');
  if (existsSync(fontsPackage)) {
    for (const file of filesIn(fontsPackage, true)) {
      if (fontExtensions.test(file) && !file.startsWith('assets/')) {
        problems.push(`packages/fonts/${file}: a font file must be in packages/fonts/assets/ with an entry in ${manifestName}`);
      }
    }
  }
  return problems;
}

// The CLI runs only when Node runs this file. `import.meta.url` has the real path (Node resolves
// symbolic links), and `process.argv[1]` can have a symbolic link, so compare the real paths.
const runAsScript = process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (runAsScript) {
  const repoRoot = join(import.meta.dirname, '../..');
  const problems = checkLicenses(repoRoot);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(`License check failed: ${problems.length} problem(s).`);
    process.exitCode = 1;
  } else {
    console.log('License check passed.');
  }
}
