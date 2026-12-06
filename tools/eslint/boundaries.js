// @ts-check

// Elements and policies of eslint-plugin-boundaries: the table "Permitted dependencies" of
// docs/architecture.md §4 (ADR-0015). Each element lists what it CAN import (allowlist);
// any other import between elements fails. Imports inside one element are not checked.
//
// Paths are relative to the repo root. The resolver in ./resolver.cjs maps
// `@magicdashboard/<name>` to `<package dir>/src/index.ts` and `@magicdashboard/<name>/<entry>`
// to `<package dir>/src/<entry>/index.ts`, so each entry other than `.` is a folder
// `src/<entry>/` [PROPOSED, ADR-0018].

/** @typedef {{ type: string, pattern: string, partialMatch: false, capture?: string[] }} ElementDescriptor */

/**
 * A folder element. The pattern matches the folder from the repo root.
 * @param {string} type
 * @param {string} pattern
 * @param {string[]} [capture]
 * @returns {ElementDescriptor}
 */
function folder(type, pattern, capture) {
  return { type, pattern, partialMatch: false, ...(capture ? { capture } : {}) };
}

// Order matters: the first descriptor that matches gives the type (`elements-single-match`).
// The more specific paths come first.
/** @type {ElementDescriptor[]} */
export const elements = [
  folder('types', 'packages/types'),
  folder('fonts', 'packages/fonts'),
  folder('capabilities', 'packages/capabilities'),

  folder('sdk-widget', 'packages/sdk/src/widget'),
  folder('sdk-provider', 'packages/sdk/src/provider'),
  folder('sdk-manifest', 'packages/sdk/src/manifest'),
  folder('sdk', 'packages/sdk'),

  // `src/<id>/` is one widget; `src/index.ts` is the registry.
  folder('widget', 'packages/widgets/src/*', ['id']),
  folder('widgets', 'packages/widgets'),

  // `src/manifest/` is the `./manifest` entry (the manifests of all the providers, for the
  // editor), so `manifest` is not a valid provider id. `src/<id>/` is one provider, and its
  // `manifest.ts` has the file category `provider-manifest`. `src/index.ts` is the runtime list.
  folder('providers-manifest', 'packages/providers/src/manifest'),
  folder('provider', 'packages/providers/src/*', ['id']),
  folder('providers', 'packages/providers'),

  folder('core', 'packages/core'),
  folder('renderer', 'packages/renderer'),
  folder('display-adapters', 'packages/display/src/adapters'),
  folder('display', 'packages/display'),
  folder('plugin-testing', 'packages/plugin-testing'),

  // The CLIs `pnpm render`, `pnpm preview` and `pnpm record` [PROPOSED, ADR-0018: `apps/server/scripts`].
  folder('render-cli', 'apps/server/scripts'),
  folder('server', 'apps/server'),
  folder('editor', 'apps/editor'),
];

/** The extensions of source files: every file that ESLint and TypeScript can read as code. */
export const sourceExtensions = '{ts,tsx,mts,cts,js,jsx,mjs,cjs}';

/** File categories: tests, and the manifest of each provider. */
export const files = [
  { category: 'test', pattern: `**/*.test.${sourceExtensions}` },
  { category: 'provider-manifest', pattern: `packages/providers/src/*/manifest.${sourceExtensions}` },
];

/**
 * @param {string | string[]} type
 * @returns {{ element: { type: string | string[] } }}
 */
const to = (type) => ({ element: { type } });

/** Every package that the server can use: all of `packages/*` except `plugin-testing`. */
const allPackagesExceptKit = [
  'types',
  'fonts',
  'capabilities',
  'sdk',
  'sdk-widget',
  'sdk-provider',
  'sdk-manifest',
  'widgets',
  'providers',
  'providers-manifest',
  'core',
  'renderer',
  'display',
  'display-adapters',
];

/**
 * @param {string} type the element that imports
 * @param {object | object[]} allow what it can import
 * @returns {object}
 */
const policy = (type, allow) => ({ from: { element: { type } }, allow: { to: allow } });

/**
 * Policies of the rule `boundaries/dependencies`. `default: 'disallow'`: an import between
 * two elements fails if no policy allows it. A file or a local import target that matches no
 * element fails with `boundaries/no-unknown-files` and `boundaries/no-unknown-dependencies`
 * (eslint.config.js): a new package must be added to `elements` and to these policies.
 */
export const dependencies = {
  default: 'disallow',
  message:
    '"{{ from.element.types.[0] }}" cannot import "{{ to.element.types.[0] }}" (docs/architecture.md §4, permitted dependencies).',
  policies: [
    // `types`: only `zod` (external, not checked here). `fonts`: nothing.
    policy('capabilities', to('types')),
    // The three entries of the sdk re-export `z`. `sdk/widget` and `sdk/manifest` run in the
    // browser: they never import the provider runtime (`sdk/provider`).
    policy('sdk', to(['types', 'capabilities'])),
    policy('sdk-widget', to(['types', 'capabilities', 'sdk'])),
    policy('sdk-manifest', to(['types', 'capabilities', 'sdk'])),
    policy('sdk-provider', to(['types', 'capabilities', 'sdk', 'sdk-manifest'])),

    // A widget: `sdk/widget`, `capabilities`, `types` and its own folder (internal, not
    // checked). Never a different widget.
    policy('widget', to(['sdk-widget', 'capabilities', 'types'])),
    // The registry imports each widget.
    policy('widgets', to(['widget', 'sdk-widget', 'capabilities', 'types'])),

    // The runtime of a provider: its own folder (internal, not checked), never a different provider.
    policy('provider', to(['sdk-provider', 'sdk-manifest', 'capabilities', 'types'])),
    // The manifest of a provider: never network code (not `sdk/provider`). The rule
    // `no-restricted-imports` of eslint.config.js also stops imports of its own runtime files.
    {
      from: { element: { type: 'provider' }, file: { categories: 'provider-manifest' } },
      disallow: { to: to('sdk-provider') },
    },
    policy('providers-manifest', [
      to(['sdk-manifest', 'capabilities', 'types']),
      { element: { type: 'provider' }, file: { categories: 'provider-manifest' } },
    ]),
    policy('providers', to(['provider', 'sdk-provider', 'sdk-manifest', 'capabilities', 'types'])),

    // The tests of a widget or a provider can also use the kit. The tests of the registries
    // (`widgets`, `providers`) use its plugin check, and the tests of the server use its provider
    // kit (system provider) and its golden comparison (card 1.35) [PROPOSED, ADR-0018]. The tests
    // of the CLIs in `apps/server/scripts` read a recording with `parseRecording` (card 1.36). The
    // code (not the tests) of the server and of the CLIs never imports the kit.
    {
      from: { element: { type: ['widget', 'provider', 'widgets', 'providers', 'server', 'render-cli'] }, file: { categories: 'test' } },
      allow: { to: to('plugin-testing') },
    },

    // `core`: `sdk/widget` for types (such as `WidgetRegistry`) and, only through the bare
    // specifier, for the pure `toSlotState` that `resolveSlots` uses [PROPOSED, ADR-0018,
    // card 1.12]. A value import through a relative path into `packages/sdk/src/widget/`
    // fails here. `@typescript-eslint/no-restricted-imports` of eslint.config.js limits the
    // names that `core` can import through the bare specifier.
    policy('core', to(['types', 'capabilities'])),
    { from: { element: { type: 'core' } }, allow: { to: to('sdk-widget'), dependency: { kind: 'type' } } },
    {
      from: { element: { type: 'core' } },
      allow: { to: to('sdk-widget'), dependency: { source: '@magicdashboard/sdk/widget' } },
    },

    // The tests of `core` can use the pure entry of `display`: the coordinator tests use the
    // refresh policy of the HAT E profile (ADR-0005, card 1.22a) [PROPOSED, ADR-0018]. The
    // code of `core` cannot, and the tests never use `display/adapters`.
    { from: { element: { type: 'core' }, file: { categories: 'test' } }, allow: { to: to('display') } },

    policy('renderer', to(['types', 'fonts', 'sdk-widget'])),
    policy('display', to('types')),
    policy('display-adapters', to(['types', 'display'])),
    policy('plugin-testing', to(['types', 'capabilities', 'sdk', 'sdk-widget', 'sdk-provider', 'sdk-manifest', 'renderer', 'display', 'fonts'])),

    policy('server', to(allPackagesExceptKit)),
    // The `pnpm render` CLI: the same as the server, but it never makes an adapter.
    policy('render-cli', to([...allPackagesExceptKit.filter((type) => type !== 'display-adapters'), 'server'])),
    // The editor: never the provider runtime or `display/adapters`.
    policy('editor', to(['types', 'capabilities', 'sdk-widget', 'fonts', 'widgets', 'providers-manifest', 'display'])),
  ],
};
