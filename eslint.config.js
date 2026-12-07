// @ts-check
import path from 'node:path';

import js from '@eslint/js';
import boundariesModule from 'eslint-plugin-boundaries';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

import { dependencies, elements, files, sourceExtensions } from './tools/eslint/boundaries.js';
import magicdashboard from './tools/eslint/plugin.js';

// Shared config for all packages. ESLint finds this file from each linted file.
// Boundary rules of card 1.4: docs/architecture.md §4 (permitted dependencies), ADR-0011,
// ADR-0015 and AGENTS.md rule 13. ESLint is an aid for the review, not a security boundary
// (architecture §7). The fixtures that prove each rule are in tests/lint/.

const repoRoot = import.meta.dirname;

// The plugin is CommonJS: at runtime, the default import is the plugin. Its types describe
// an ES module with a `default` export, so TypeScript needs this cast.
const boundaries = /** @type {import('eslint').ESLint.Plugin} */ (/** @type {unknown} */ (boundariesModule));
/**
 * Every source file under `dir` (all the extensions of `sourceExtensions`).
 * @param {string} dir
 * @returns {string}
 */
const sourcesIn = (dir) => `${dir}/**/*.${sourceExtensions}`;
/**
 * Every test file under `dir`.
 * @param {string} dir
 * @returns {string}
 */
const testsIn = (dir) => `${dir}/**/*.test.${sourceExtensions}`;

const sourceFiles = [sourcesIn('apps'), sourcesIn('packages')];

// The `Clock` implementation is the only code that reads the current time
// [PROPOSED, ADR-0018: `apps/server/src/clock/`, card 1.5]. In the editor, only the file that
// makes the render context of the canvas reads it [PROPOSED, ADR-0018, row "Editor render
// context", card 1.29].
const clockImplementation = 'apps/server/src/clock/**';
const editorClock = 'apps/editor/src/clock.ts';

/** The patterns of the provider `http` that only tests import (card 1.17, ADR-0018). */
const serverHttpPatterns = [
  {
    regex: '(^|/)http/loopback(\\.[cm]?[jt]s)?$',
    message: 'The loopback client of the provider `http` is only for tests (card 1.17, ADR-0018). Use `createHttpClient`.',
  },
  {
    regex: '(^|/)http/client(\\.[cm]?[jt]s)?$',
    importNames: ['makeHttpClient'],
    message: 'Make the provider `http` with `createHttpClient` (card 1.17, ADR-0018).',
  },
];
/**
 * The fake clock and the fake timers are test doubles (card 1.34): only the tests of the server
 * and the E2E harness (`e2e/fake-clock-server.ts`) import them, so no entry of the server and no
 * API route can change the time of the device [PROPOSED, ADR-0018, row "Editor E2E"].
 */
const fakeClockFiles = ['apps/server/src/clock/fake-clock.ts', 'apps/server/src/clock/fake-timers.ts'];
const fakeClockPattern = {
  regex: '(^|/)fake-(clock|timers)(\\.[cm]?[jt]s)?$',
  message: 'The fake clock and the fake timers are only for tests (card 1.34, ADR-0018 row "Editor E2E").',
};
/** The same rule for `import()`, which `no-restricted-imports` does not see. `\x2f` is `/`. */
const fakeClockDynamicImport = {
  selector: "ImportExpression[source.value=/(^|\\x2f)fake-(clock|timers)([.][cm]?[jt]s)?$/]",
  message: 'No `import()` of the fake clock or of the fake timers: they are only for tests (card 1.34, ADR-0018 row "Editor E2E").',
};

// --- Lists ------------------------------------------------------------------------------

/**
 * Escapes a module name for a regular expression.
 * @param {string} name
 */
const escapeRegex = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Allowlist of external modules (npm packages and Node APIs) for one row of architecture §4.
 * Each external module that is not in `allowed` fails. Relative paths, absolute paths and
 * `@magicdashboard/*` are not external: `boundaries/dependencies` checks them.
 * @param {string[]} allowed module names; a subpath (`zod/v4`) is also allowed
 * @param {string} message
 * @returns {{ paths: object[], patterns: object[] }}
 */
const onlyExternal = (allowed, message) => ({
  paths: [],
  patterns: [
    {
      regex: `^(?![./]|@magicdashboard/${allowed.map((name) => `|${escapeRegex(name)}(?:/|$)`).join('')})`,
      message,
    },
  ],
});

const widgetImports =
  'A widget imports only `@magicdashboard/sdk/widget`, `capabilities`, `types` and its own files: no npm package, Node API or network code (docs/architecture.md §4).';
const providerImports =
  'A provider imports only `@magicdashboard/sdk/provider`, `sdk/manifest`, `capabilities`, `types` and its own files: no npm package, Node API or network code. It uses only the `http` that it receives (docs/architecture.md §4, ADR-0011).';
const manifestImports =
  'A provider manifest imports only `@magicdashboard/sdk/manifest`, `capabilities` and `types`: no npm package, Node API or network code (docs/architecture.md §4, ADR-0011).';
/** @param {string} name @param {string} allowed */
const leafImports = (name, allowed) =>
  `\`${name}\` imports no npm package or Node API other than ${allowed} (docs/architecture.md §4).`;

// The external modules of `renderer` [PROPOSED, ADR-0018]: Satori, the default rasterizer, the
// PNG encoder (ADR-0003) and the Node APIs that read the font files of `packages/fonts`.
const rendererModules = ['satori', '@resvg/resvg-js', 'fast-png', 'node:fs/promises', 'node:module'];
const rendererImports = leafImports('renderer', rendererModules.map((name) => `\`${name}\``).join(', '));

// The external modules of `display/adapters` (server only) [PROPOSED, ADR-0018, card 1.13b]:
// the file adapter writes with `node:fs/promises` and makes paths with `node:path`. Its tests
// can also make a temporary folder (`node:os`), decode the PNG (`fast-png`) and use `vitest`.
const displayAdapterModules = ['node:fs/promises', 'node:path'];
const displayAdapterImports = leafImports('display/adapters', displayAdapterModules.map((name) => `\`${name}\``).join(', '));
// Only the HAT (E) adapter (`src/adapters/hat-e/`, card 3.2, ADR-0021) can also start its helper
// with `node:child_process` (fixed command, no shell) and find the helper file with `node:url`.
const hatEAdapterModules = [...displayAdapterModules, 'node:child_process', 'node:url'];
const hatEAdapterImports = leafImports('display/adapters/hat-e', hatEAdapterModules.map((name) => `\`${name}\``).join(', '));

const ownFiles = {
  paths: [],
  patterns: [
    {
      regex: '^\\.{1,2}(?:/|$)',
      message: 'A provider `manifest.ts` imports only `sdk/manifest`, `capabilities` and `types`: no network code (ADR-0011).',
    },
  ],
};

/**
 * One `no-restricted-imports` entry from several lists. Flat config does not merge the
 * options of a rule: a later block replaces them, so each block gives its full list.
 * @param {...{ paths: object[], patterns: object[] }} lists
 * @returns {import('eslint').Linter.RuleEntry}
 */
const restrictedImports = (...lists) => [
  'error',
  { paths: lists.flatMap((list) => list.paths), patterns: lists.flatMap((list) => list.patterns) },
];

const clockMessage = 'Read the time from the injected `Clock` (AGENTS.md rule 13), not from `Date`.';
const currentTime = [
  // `Date.now()`, `Date['now']()` and a reference such as `const now = Date.now`.
  { selector: "MemberExpression[object.name='Date'][property.name='now']", message: clockMessage },
  { selector: "MemberExpression[object.name='Date'][property.value='now']", message: clockMessage },
  { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: clockMessage },
  { selector: "CallExpression[callee.name='Date']", message: clockMessage },
  // `globalThis.Date`, `window.Date` and similar.
  { selector: "MemberExpression[object.name=/^(globalThis|window|self|global)$/][property.name='Date']", message: clockMessage },
];

const innerHtmlMessage = 'No `dangerouslySetInnerHTML` in a widget: text always goes as text (ADR-0011).';
const innerHtml = [
  { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: innerHtmlMessage },
  { selector: "Property[key.name='dangerouslySetInnerHTML']", message: innerHtmlMessage },
];

// `no-restricted-imports` does not see `import()` or `import x = require(...)`. Widgets and
// providers use only static `import` statements, so the lint can check each import
// [PROPOSED, ADR-0018].
const dynamicImport = [
  {
    selector: 'ImportExpression',
    message: 'No `import()` in a widget or a provider: use a static import, so that the lint can check it (ADR-0011).',
  },
  {
    selector: "TSImportEqualsDeclaration[moduleReference.type='TSExternalModuleReference']",
    message: 'No `import x = require(...)` in a widget or a provider: use a static import, so that the lint can check it (ADR-0011).',
  },
];

// The loopback client and the internal factory of the provider `http` are only for tests
// (card 1.17). A static import is checked by `no-restricted-imports`; this checks `import()`.
// An `import()` with a computed module name cannot be checked, so it fails too [PROPOSED, ADR-0018].
// `\x2f` is `/`: the selector parser does not accept a `/` in a regular expression.
const computedDynamicImport = {
  selector: "ImportExpression:not([source.type='Literal'])",
  message: 'Use a module name as a string in `import()`, so that the lint can check it (card 1.17, ADR-0018).',
};
const serverHttpDynamicImport = [
  {
    selector: "ImportExpression[source.value=/(^|\\x2f)http\\x2f(loopback|client)([.][cm]?[jt]s)?$/]",
    message: 'No `import()` of the loopback client or of the internal factory of the provider `http` (card 1.17, ADR-0018). Use `createHttpClient`.',
  },
  computedDynamicImport,
];

const networkGlobals = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'];
const fetchMessage = 'No global network access. A provider uses only the `http` that it receives (ADR-0011).';

/**
 * @param {string[]} names
 * @param {string} message
 */
const globals = (names, message) => names.map((name) => ({ name, message }));

/**
 * `globalThis.fetch` and similar, which `no-restricted-globals` does not see.
 * @param {string[]} names
 * @param {string} message
 */
const globalProperties = (names, message) =>
  ['globalThis', 'window', 'self', 'global'].flatMap((object) =>
    names.map((property) => ({ object, property, message })),
  );

const widgetMessage =
  'A widget is a pure function: no `Date`, `Intl`, random values, network or Node APIs (ADR-0011). Use `ctx.now` and `fmt`.';
// Globals that give the time, random values, the locale of the machine or I/O. `Intl`: a
// widget formats with `fmt`, which uses `ctx.locale` and `ctx.timeZone`
// (`new Intl.DateTimeFormat().format()` gives the current time) [PROPOSED, ADR-0018].
const widgetGlobals = ['Date', 'Intl', 'Temporal', 'performance', 'crypto', 'process', 'require', 'module', ...networkGlobals];

/**
 * The values that `core` can import from `@magicdashboard/sdk/widget`. Type imports are
 * always allowed (the `WidgetRegistry` type and the slot types).
 * @param {string[]} values
 * @returns {import('eslint').Linter.RuleEntry}
 */
const coreSdkImports = (values) => [
  'error',
  {
    paths: [
      {
        name: '@magicdashboard/sdk/widget',
        allowImportNames: values,
        allowTypeImports: true,
        message: `\`core\` imports from \`sdk/widget\` only types and ${values.map((value) => `\`${value}\``).join(', ')} (docs/architecture.md §4, ADR-0018).`,
      },
    ],
  },
];

// `core` has no `import()` or `import x = require(...)`: the lint checks the names that it
// imports from `sdk/widget` only in static `import` statements.
const coreDynamicImport = [
  { selector: 'ImportExpression', message: 'No `import()` in `core`: use a static import, so that the lint can check it.' },
  {
    selector: "TSImportEqualsDeclaration[moduleReference.type='TSExternalModuleReference']",
    message: 'No `import x = require(...)` in `core`: use a static import, so that the lint can check it.',
  },
];

// --- Config -----------------------------------------------------------------------------

export default defineConfig(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/.turbo/**', '**/coverage/**'],
  },
  js.configs.recommended,
  tseslint.configs.recommended,

  // The repo tools are CommonJS where a library requires it (the import resolver).
  {
    files: ['tools/**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { require: 'readonly', module: 'writable', __dirname: 'readonly' },
    },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },

  // Dependencies between packages and folders: allowlist for each element.
  {
    files: sourceFiles,
    plugins: { boundaries },
    settings: {
      'boundaries/root-path': repoRoot,
      'boundaries/elements': elements,
      'boundaries/files': files,
      'boundaries/elements-single-match': true,
      'import/resolver': { [path.join(repoRoot, 'tools/eslint/resolver.cjs')]: {} },
    },
    rules: {
      'boundaries/dependencies': ['error', dependencies],
      // A file or a local import target that matches no element fails: a new package does
      // not get past the boundaries (it must be added to tools/eslint/boundaries.js).
      'boundaries/no-unknown-files': 'error',
      'boundaries/no-unknown-dependencies': ['error', { require: 'element' }],
    },
  },

  // Time comes from the injected `Clock`, except in the `Clock` implementation.
  {
    files: sourceFiles,
    ignores: [clockImplementation, editorClock],
    rules: {
      'no-restricted-syntax': ['error', ...currentTime],
    },
  },

  // Widgets: pure functions (ADR-0011).
  {
    files: [sourcesIn('packages/widgets/src')],
    plugins: { magicdashboard },
    rules: {
      'no-restricted-syntax': ['error', ...currentTime, ...innerHtml, ...dynamicImport],
      'no-restricted-globals': ['error', ...globals(widgetGlobals, widgetMessage)],
      'no-restricted-properties': [
        'error',
        ...globalProperties(widgetGlobals, widgetMessage),
        { object: 'Math', property: 'random', message: widgetMessage },
      ],
      'no-restricted-imports': restrictedImports(onlyExternal([], widgetImports)),
      'magicdashboard/widget-asset-src': 'error',
    },
  },

  // Providers: only the `http` that they receive (ADR-0011).
  {
    files: [sourcesIn('packages/providers/src')],
    rules: {
      'no-restricted-syntax': ['error', ...currentTime, ...dynamicImport],
      'no-restricted-globals': ['error', ...globals([...networkGlobals, 'require', 'module'], fetchMessage)],
      'no-restricted-properties': ['error', ...globalProperties(networkGlobals, fetchMessage)],
      'no-restricted-imports': restrictedImports(onlyExternal([], providerImports)),
    },
  },

  // The `./manifest` entry of `providers`: the editor imports it, so no network code and no
  // Node APIs.
  {
    files: [sourcesIn('packages/providers/src/manifest')],
    rules: {
      'no-restricted-imports': restrictedImports(onlyExternal([], manifestImports)),
    },
  },

  // The manifest of a provider: only `sdk/manifest`, `capabilities` and `types`. Not its own
  // files: they are the runtime of the provider (network code).
  {
    files: [`packages/providers/src/*/manifest.${sourceExtensions}`],
    rules: {
      'no-restricted-imports': restrictedImports(onlyExternal([], manifestImports), ownFiles),
    },
  },

  // The tests of a widget or a provider can also import `vitest`.
  {
    files: [testsIn('packages/widgets/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['vitest'], widgetImports)) },
  },
  {
    files: [testsIn('packages/providers/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['vitest'], providerImports)) },
  },

  // The leaves of the graph: external modules only from the closed list of architecture §4.
  // Their tests can also import `vitest`.
  {
    files: [sourcesIn('packages/types/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['zod'], leafImports('types', '`zod`'))) },
  },
  {
    files: [testsIn('packages/types/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['zod', 'vitest'], leafImports('types', '`zod`'))) },
  },
  {
    files: [sourcesIn('packages/fonts/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal([], leafImports('fonts', 'nothing'))) },
  },
  {
    files: [testsIn('packages/fonts/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['vitest'], leafImports('fonts', 'nothing'))) },
  },
  {
    files: [sourcesIn('packages/capabilities/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['zod'], leafImports('capabilities', '`zod`'))) },
  },
  {
    files: [testsIn('packages/capabilities/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['zod', 'vitest'], leafImports('capabilities', '`zod`'))) },
  },
  // `renderer`: the npm packages of ADR-0003 and the Node APIs that read the font files
  // [PROPOSED, ADR-0018]. Its tests can also import `vitest`.
  {
    files: [sourcesIn('packages/renderer/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(rendererModules, rendererImports)) },
  },
  {
    files: [testsIn('packages/renderer/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal([...rendererModules, 'vitest'], rendererImports)) },
  },
  // `display` (`.`): pure, it also runs in the browser (editor). Only `fast-png`, for the
  // `encode` of the file profile [PROPOSED, ADR-0018, card 1.13]: no Node API. Its tests can
  // also import `vitest`, and `node:fs/promises` to read the driver fixture of the HAT (E)
  // (card 3.1): the tests run in Node and are not in the build [PROPOSED, ADR-0018]. The
  // adapters (`src/adapters/`, server only) have their own list below.
  {
    files: [sourcesIn('packages/display/src')],
    ignores: [sourcesIn('packages/display/src/adapters')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['fast-png'], leafImports('display', '`fast-png`'))) },
  },
  {
    files: [testsIn('packages/display/src')],
    ignores: [sourcesIn('packages/display/src/adapters')],
    rules: {
      'no-restricted-imports': restrictedImports(onlyExternal(['fast-png', 'vitest', 'node:fs/promises'], leafImports('display', '`fast-png`'))),
    },
  },
  // `display/adapters` (server only): the closed lists above (the HAT (E) adapter has its own).
  {
    files: [sourcesIn('packages/display/src/adapters')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(displayAdapterModules, displayAdapterImports)) },
  },
  {
    files: [testsIn('packages/display/src/adapters')],
    rules: {
      'no-restricted-imports': restrictedImports(
        onlyExternal([...displayAdapterModules, 'node:os', 'fast-png', 'vitest'], displayAdapterImports),
      ),
    },
  },
  {
    files: [sourcesIn('packages/display/src/adapters/hat-e')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(hatEAdapterModules, hatEAdapterImports)) },
  },
  {
    files: [testsIn('packages/display/src/adapters/hat-e')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal([...hatEAdapterModules, 'node:os', 'vitest'], hatEAdapterImports)) },
  },
  // `core`: from `sdk/widget`, only types and the pure `toSlotState` (`resolveSlots`). Not the
  // render code of the SDK: `core` validates and resolves, the renderer draws [PROPOSED,
  // ADR-0018, card 1.12]. Its tests (and their fixtures in `src/test-support.ts`) can also
  // make test widgets with `defineWidget`, `slot` and `z`.
  // `core` is a leaf for npm: no npm package or Node API. Its tests can also import `vitest`.
  // No `import()`: `no-restricted-imports` does not see it.
  {
    files: [sourcesIn('packages/core/src')],
    rules: {
      'no-restricted-syntax': ['error', ...currentTime, ...coreDynamicImport],
      'no-restricted-imports': restrictedImports(onlyExternal([], leafImports('core', 'nothing'))),
      '@typescript-eslint/no-restricted-imports': coreSdkImports(['toSlotState']),
    },
  },
  {
    files: [testsIn('packages/core/src'), 'packages/core/src/test-support.ts'],
    rules: {
      'no-restricted-imports': restrictedImports(onlyExternal(['vitest'], leafImports('core', 'nothing'))),
      '@typescript-eslint/no-restricted-imports': coreSdkImports(['toSlotState', 'defineWidget', 'slot', 'z']),
    },
  },
  {
    files: [sourcesIn('packages/sdk/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['zod'], leafImports('sdk', '`zod`'))) },
  },
  {
    files: [testsIn('packages/sdk/src')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['zod', 'vitest'], leafImports('sdk', '`zod`'))) },
  },
  // `sdk/provider` (server only) also uses `cockatiel` for the backoff of the retries [PROPOSED,
  // ADR-0018, card 2.7]. The other entries (`widget`, `manifest`) stay with `zod` only: the
  // editor imports them.
  {
    files: [sourcesIn('packages/sdk/src/provider')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['zod', 'cockatiel'], leafImports('sdk/provider', '`zod` and `cockatiel`'))) },
  },
  {
    files: [testsIn('packages/sdk/src/provider')],
    rules: { 'no-restricted-imports': restrictedImports(onlyExternal(['zod', 'cockatiel', 'vitest'], leafImports('sdk/provider', '`zod` and `cockatiel`'))) },
  },

  // The provider `http` [PROPOSED, ADR-0018, card 1.17]: only tests use the loopback client,
  // and only `src/http/` makes a client with a mode. The rest of the server (and its scripts)
  // uses `createHttpClient`, which has no option that permits loopback addresses.
  // `no-restricted-imports` does not see `import()`: `no-restricted-syntax` checks it.
  {
    files: [sourcesIn('apps/server')],
    ignores: [testsIn('apps/server'), 'apps/server/src/http/**', clockImplementation],
    rules: { 'no-restricted-syntax': ['error', ...currentTime, ...serverHttpDynamicImport, fakeClockDynamicImport] },
  },
  {
    files: [clockImplementation],
    ignores: [testsIn('apps/server')],
    rules: { 'no-restricted-syntax': ['error', ...serverHttpDynamicImport, fakeClockDynamicImport] },
  },
  // `src/http/` may import the loopback client, but not the fake clock. `no-restricted-syntax` of a
  // later block replaces the one of an earlier block, so this one keeps the `Date.now()` rule too.
  {
    files: ['apps/server/src/http/**'],
    ignores: [testsIn('apps/server')],
    rules: { 'no-restricted-syntax': ['error', ...currentTime, fakeClockDynamicImport, computedDynamicImport] },
  },
  {
    files: [sourcesIn('apps/server')],
    ignores: [testsIn('apps/server'), 'apps/server/src/http/**', ...fakeClockFiles],
    rules: { 'no-restricted-imports': ['error', { patterns: [...serverHttpPatterns, fakeClockPattern] }] },
  },
  {
    files: ['apps/server/src/http/**'],
    ignores: [testsIn('apps/server')],
    rules: { 'no-restricted-imports': ['error', { patterns: [fakeClockPattern] }] },
  },
  // The fake timers are made on the fake clock: only these two files import each other.
  {
    files: fakeClockFiles,
    rules: { 'no-restricted-imports': ['error', { patterns: serverHttpPatterns }] },
  },
);
