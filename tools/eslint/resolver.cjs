// @ts-check
'use strict';

// Import resolver for eslint-plugin-boundaries (interface version 2 of eslint-module-utils).
//
// It finds the source file of an import from its specifier only. It does not read
// `node_modules`, `exports` or `dist`, so the boundary rules give the same result before
// and after a build, and for entries that do not exist yet (card 1.4, ADR-0018):
//
// - `@magicdashboard/<name>`         → `<package dir>/src/index.ts`
// - `@magicdashboard/<name>/<entry>` → `<package dir>/src/<entry>/index.ts`
// - `./x.js`, `../y/z.js`, `.`, `..` → the same path, relative to the importing file
// - `/abs/path`                      → the same path
//
// An `@magicdashboard/<name>` that is not a workspace package resolves to
// `packages/<name>/src/...`, a path in the repo that matches no element: the rule
// `boundaries/no-unknown-dependencies` stops it (fail closed). The list of packages is read
// again when a name is not found, so a long-running ESLint (IDE) sees a new package.
//
// Any other specifier (`zod`, `node:fs`) is not found: the plugin treats it as external,
// and `no-restricted-imports` controls it.

const fs = require('node:fs');
const path = require('node:path');

const scope = '@magicdashboard/';
const repoRoot = path.resolve(__dirname, '..', '..');

/** @type {Map<string, string> | undefined} */
let packageDirs;

/**
 * Reads the name of each workspace package (`apps/*`, `packages/*`).
 * @returns {Map<string, string>} package name → absolute package directory
 */
function readWorkspacePackages() {
  const found = new Map();
  for (const group of ['apps', 'packages']) {
    const groupDir = path.join(repoRoot, group);
    if (!fs.existsSync(groupDir)) continue;
    for (const entry of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifest = path.join(groupDir, entry.name, 'package.json');
      if (!fs.existsSync(manifest)) continue;
      const { name } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      if (typeof name === 'string') found.set(name, path.join(groupDir, entry.name));
    }
  }
  return found;
}

/**
 * The directory of a workspace package. On a miss, the list is read again once.
 * @param {string} name
 * @returns {string | undefined}
 */
function packageDir(name) {
  packageDirs ??= readWorkspacePackages();
  if (!packageDirs.has(name)) packageDirs = readWorkspacePackages();
  return packageDirs.get(name);
}

/**
 * @param {string} source
 * @returns {boolean}
 */
const isPath = (source) =>
  source === '.' || source === '..' || source.startsWith('./') || source.startsWith('../') || path.isAbsolute(source);

/**
 * @param {string} source the specifier as written in the import
 * @param {string} file absolute path of the importing file
 * @returns {{ found: boolean, path?: string | null }}
 */
function resolve(source, file) {
  if (isPath(source)) {
    return { found: true, path: path.resolve(path.dirname(file), source) };
  }
  if (source.startsWith(scope)) {
    const [name = '', ...entry] = source.slice(scope.length).split('/');
    const dir = packageDir(`${scope}${name}`) ?? path.join(repoRoot, 'packages', name);
    return { found: true, path: path.join(dir, 'src', ...entry, 'index.ts') };
  }
  return { found: false };
}

module.exports = { interfaceVersion: 2, resolve };
