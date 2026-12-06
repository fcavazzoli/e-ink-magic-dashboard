import { describe, expect, it } from 'vitest';

import { failingRules, importOf, typeImportOf } from './lint.js';

// Card 1.4: one fixture for each row of the table "Permitted dependencies" of
// docs/architecture.md §4. For each row, an allowed import passes and a prohibited import
// fails. The fixtures are virtual files: `file` is where the code would be in the repo.

interface Row {
  row: string;
  file: string;
  allowed: string;
  prohibited: { code: string; rule: string }[];
}

const boundary = 'boundaries/dependencies';
const imports = 'no-restricted-imports';
const tsImports = '@typescript-eslint/no-restricted-imports';

const rows: Row[] = [
  {
    row: '`types` → `zod`',
    file: 'packages/types/src/fixture.ts',
    allowed: importOf('zod'),
    prohibited: [{ code: importOf('@magicdashboard/capabilities'), rule: boundary }],
  },
  {
    row: '`fonts` → nothing',
    file: 'packages/fonts/src/fixture.ts',
    allowed: importOf('./inter/metadata.js'),
    prohibited: [{ code: importOf('@magicdashboard/types'), rule: boundary }],
  },
  {
    row: '`capabilities` → `zod`, `types`',
    file: 'packages/capabilities/src/fixture.ts',
    allowed: importOf('@magicdashboard/types'),
    prohibited: [{ code: importOf('@magicdashboard/sdk'), rule: boundary }],
  },
  {
    row: '`sdk` → `zod`, `types`, `capabilities`',
    file: 'packages/sdk/src/widget/fixture.ts',
    allowed: importOf('@magicdashboard/capabilities'),
    prohibited: [
      { code: importOf('@magicdashboard/renderer'), rule: boundary },
      // `sdk/widget` runs in the browser (editor): never the provider runtime.
      { code: importOf('@magicdashboard/sdk/provider'), rule: boundary },
    ],
  },
  {
    row: '`sdk/manifest` → `zod`, `types`, `capabilities` (never the provider runtime)',
    file: 'packages/sdk/src/manifest/fixture.ts',
    allowed: importOf('@magicdashboard/capabilities'),
    prohibited: [
      // The editor imports `sdk/manifest`: a relative import of `sdk/provider` also fails.
      { code: importOf('../provider/errors.js'), rule: boundary },
      { code: importOf('@magicdashboard/sdk/provider'), rule: boundary },
    ],
  },
  {
    row: '`widgets/src/<id>/` → `sdk/widget`, `capabilities`, `types`, its own files',
    file: 'packages/widgets/src/price/index.tsx',
    allowed: importOf('@magicdashboard/sdk/widget') + importOf('./format.js').replaceAll('value', 'other'),
    prohibited: [
      { code: importOf('../weather/index.js'), rule: boundary },
      { code: importOf('@magicdashboard/sdk/provider'), rule: boundary },
      { code: importOf('@magicdashboard/renderer'), rule: boundary },
      { code: importOf('@magicdashboard/plugin-testing'), rule: boundary },
      { code: importOf('node:fs'), rule: imports },
      { code: importOf('axios'), rule: imports },
    ],
  },
  {
    row: '`providers/src/<id>/manifest.ts` → `sdk/manifest`, `capabilities`, `types`',
    file: 'packages/providers/src/coingecko/manifest.ts',
    allowed: importOf('@magicdashboard/sdk/manifest'),
    prohibited: [
      { code: importOf('@magicdashboard/sdk/provider'), rule: boundary },
      { code: importOf('./client.js'), rule: imports },
      { code: importOf('undici'), rule: imports },
      { code: importOf('node:https'), rule: imports },
    ],
  },
  {
    row: '`providers/src/<id>/` (runtime) → `sdk/provider`, `sdk/manifest`, `capabilities`, `types`, its own files',
    file: 'packages/providers/src/coingecko/index.ts',
    allowed: importOf('@magicdashboard/sdk/provider') + importOf('./manifest.js').replaceAll('value', 'other'),
    prohibited: [
      { code: importOf('../kraken/index.js'), rule: boundary },
      { code: importOf('@magicdashboard/sdk/widget'), rule: boundary },
      { code: importOf('node:http'), rule: imports },
    ],
  },
  {
    row: '`core` → `types`, `capabilities`, `sdk/widget` (the types and `toSlotState`)',
    file: 'packages/core/src/fixture.ts',
    allowed:
      typeImportOf('@magicdashboard/sdk/widget') +
      "import { toSlotState } from '@magicdashboard/sdk/widget';\nexport const slotState = toSlotState;\n" +
      importOf('@magicdashboard/capabilities'),
    prohibited: [
      { code: "import { renderWidget } from '@magicdashboard/sdk/widget';\nexport const render = renderWidget;\n", rule: tsImports },
      { code: importOf('../../sdk/src/widget/render.js'), rule: boundary },
      { code: "export const load = () => import('@magicdashboard/sdk/widget');\n", rule: 'no-restricted-syntax' },
      { code: importOf('zod'), rule: imports },
      { code: importOf('@magicdashboard/sdk/provider'), rule: boundary },
      { code: importOf('@magicdashboard/sdk/manifest'), rule: boundary },
      { code: importOf('@magicdashboard/widgets'), rule: boundary },
      { code: importOf('@magicdashboard/renderer'), rule: boundary },
    ],
  },
  {
    row: '`*.test.ts` in `core` → the same as `core` + `display` (`.`)',
    file: 'packages/core/src/coordinator/transition.test.ts',
    allowed: importOf('@magicdashboard/display'),
    prohibited: [
      { code: importOf('@magicdashboard/display/adapters'), rule: boundary },
      { code: importOf('@magicdashboard/renderer'), rule: boundary },
    ],
  },
  {
    row: '`renderer` → `types`, `fonts`, `sdk/widget`',
    file: 'packages/renderer/src/fixture.ts',
    allowed: importOf('@magicdashboard/fonts'),
    prohibited: [
      { code: importOf('@magicdashboard/widgets'), rule: boundary },
      { code: importOf('@magicdashboard/display'), rule: boundary },
    ],
  },
  {
    row: '`display` (`.`) → `types`',
    file: 'packages/display/src/hat-e/fixture.ts',
    allowed: importOf('@magicdashboard/types'),
    prohibited: [
      { code: importOf('@magicdashboard/display/adapters'), rule: boundary },
      { code: importOf('../adapters/file/index.js'), rule: boundary },
    ],
  },
  {
    row: '`display/adapters` → `types`, `display`',
    file: 'packages/display/src/adapters/file/index.ts',
    allowed: importOf('@magicdashboard/display'),
    prohibited: [{ code: importOf('@magicdashboard/renderer'), rule: boundary }],
  },
  {
    row: '`plugin-testing` → `types`, `capabilities`, `sdk`, `renderer`, `display` (`.`), `fonts`',
    file: 'packages/plugin-testing/src/fixture.ts',
    allowed: importOf('@magicdashboard/renderer'),
    prohibited: [
      { code: importOf('@magicdashboard/display/adapters'), rule: boundary },
      { code: importOf('@magicdashboard/widgets'), rule: boundary },
    ],
  },
  {
    row: '`*.test.ts` in `widgets/src/<id>/` → its folder + `plugin-testing`',
    file: 'packages/widgets/src/price/price.test.tsx',
    allowed: importOf('@magicdashboard/plugin-testing'),
    prohibited: [{ code: importOf('@magicdashboard/renderer'), rule: boundary }],
  },
  {
    row: '`*.test.ts` in `providers/src/<id>/` → its folder + `plugin-testing`',
    file: 'packages/providers/src/coingecko/coingecko.test.ts',
    allowed: importOf('@magicdashboard/plugin-testing'),
    prohibited: [{ code: importOf('@magicdashboard/display'), rule: boundary }],
  },
  {
    row: '`server` → all `packages/*` except `plugin-testing`',
    file: 'apps/server/src/fixture.ts',
    allowed: importOf('@magicdashboard/display/adapters'),
    prohibited: [{ code: importOf('@magicdashboard/plugin-testing'), rule: boundary }],
  },
  {
    row: '`editor` → `types`, `capabilities`, `sdk/widget`, `fonts`, `widgets`, `providers/manifest`, `display` (`.`)',
    file: 'apps/editor/src/fixture.tsx',
    allowed: importOf('@magicdashboard/providers/manifest'),
    prohibited: [
      { code: importOf('@magicdashboard/providers'), rule: boundary },
      { code: importOf('@magicdashboard/sdk/provider'), rule: boundary },
      { code: importOf('@magicdashboard/display/adapters'), rule: boundary },
      { code: importOf('../../../packages/display/src/adapters/file/index.js'), rule: boundary },
    ],
  },
];

describe.each(rows)('permitted dependencies: $row', ({ file, allowed, prohibited }) => {
  it('an allowed import passes', async () => {
    expect(await failingRules(file, allowed)).toEqual([]);
  });

  it.each(prohibited)('a prohibited import fails: $code', async ({ code, rule }) => {
    expect(await failingRules(file, code)).toContain(rule);
  });
});

describe('a `core` file that is not a test', () => {
  it('cannot import `display`', async () => {
    expect(await failingRules('packages/core/src/coordinator/transition.ts', importOf('@magicdashboard/display'))).toEqual([boundary]);
  });
});

describe('a widget or provider file that is not a test', () => {
  it('cannot import the plugin-testing kit', async () => {
    expect(await failingRules('packages/widgets/src/price/index.tsx', importOf('@magicdashboard/plugin-testing'))).toEqual([boundary]);
    expect(await failingRules('packages/providers/src/coingecko/index.ts', importOf('@magicdashboard/plugin-testing'))).toEqual([boundary]);
  });
});

describe('the tests of the registries and of the server (card 1.35)', () => {
  it('can import the plugin-testing kit', async () => {
    expect(await failingRules('packages/widgets/src/index.test.ts', importOf('@magicdashboard/plugin-testing'))).toEqual([]);
    expect(await failingRules('packages/providers/src/index.test.ts', importOf('@magicdashboard/plugin-testing'))).toEqual([]);
    expect(await failingRules('apps/server/src/server.test.ts', importOf('@magicdashboard/plugin-testing'))).toEqual([]);
  });

  it('the code of the registries and of the server cannot import the kit', async () => {
    expect(await failingRules('packages/widgets/src/index.ts', importOf('@magicdashboard/plugin-testing'))).toEqual([boundary]);
    expect(await failingRules('packages/providers/src/index.ts', importOf('@magicdashboard/plugin-testing'))).toEqual([boundary]);
    expect(await failingRules('apps/server/src/server.ts', importOf('@magicdashboard/plugin-testing'))).toEqual([boundary]);
  });
});

describe('the `pnpm render` CLI (apps/server/scripts)', () => {
  it('uses the pure display and the server composition', async () => {
    expect(await failingRules('apps/server/scripts/render.ts', importOf('@magicdashboard/display'))).toEqual([]);
    expect(await failingRules('apps/server/scripts/render.ts', importOf('../src/compose.js'))).toEqual([]);
  });

  it('never imports the display adapters', async () => {
    expect(await failingRules('apps/server/scripts/render.ts', importOf('@magicdashboard/display/adapters'))).toEqual([boundary]);
    // The resolver does not read `exports`: the rule holds also when `display` exports `./adapters`.
    expect(await failingRules('apps/server/scripts/render-cli.ts', importOf('../../../packages/display/src/adapters/file/index.js'))).toEqual([
      boundary,
    ]);
  });
});

describe('the `./manifest` entry of providers', () => {
  it('collects the manifest of each provider, not its runtime', async () => {
    const file = 'packages/providers/src/manifest/index.ts';
    expect(await failingRules(file, importOf('../coingecko/manifest.js'))).toEqual([]);
    expect(await failingRules(file, importOf('../coingecko/index.js'))).toEqual([boundary]);
  });
});

describe('re-exports and `import()` are dependencies too', () => {
  it.each([
    ['apps/editor/src/fixture.ts', "export { value } from '@magicdashboard/display/adapters';"],
    ['apps/editor/src/fixture.ts', "export * from '@magicdashboard/providers';"],
    ['apps/editor/src/fixture.ts', "export const load = () => import('@magicdashboard/providers');"],
    ['packages/widgets/src/price/index.tsx', "export * from '../weather/index.js';"],
  ])('%s: %s fails', async (file, code) => {
    expect(await failingRules(file, code)).toContain(boundary);
  });
});

describe('a package or folder that no element describes fails (fail closed)', () => {
  it('a widget cannot import a workspace package that the boundaries do not know', async () => {
    expect(await failingRules('packages/widgets/src/price/index.tsx', importOf('@magicdashboard/newpkg'))).toContain(
      'boundaries/no-unknown-dependencies',
    );
  });

  it('a source file in a package that the boundaries do not know fails', async () => {
    expect(await failingRules('packages/newpkg/src/index.ts', importOf('@magicdashboard/plugin-testing'))).toContain(
      'boundaries/no-unknown-files',
    );
  });

  it.each([
    ['`..` (the widgets registry)', '..'],
    ['an absolute path', '/Users/someone/project/packages/widgets/src/weather/index.js'],
  ])('a widget cannot import %s', async (_name, specifier) => {
    const rules = await failingRules('packages/widgets/src/price/index.tsx', importOf(specifier));
    expect(rules.some((rule) => rule.startsWith('boundaries/'))).toBe(true);
  });
});

describe('external modules: only the closed list of architecture §4', () => {
  it.each([
    ['packages/widgets/src/price/index.tsx', 'react'],
    ['packages/widgets/src/price/index.tsx', 'zod'],
    ['packages/providers/src/github/index.ts', '@octokit/rest'],
    ['packages/providers/src/github/index.ts', 'node:module'],
    ['packages/providers/src/github/manifest.ts', 'zod'],
    ['packages/providers/src/manifest/index.ts', 'lodash'],
    ['packages/types/src/fixture.ts', 'date-fns'],
    ['packages/capabilities/src/fixture.ts', 'node:fs'],
    ['packages/sdk/src/widget/fixture.ts', 'react'],
    ['packages/fonts/src/fixture.ts', 'zod'],
    ['packages/types/src/fixture.ts', 'vitest'],
    ['packages/renderer/src/fixture.ts', 'sharp'],
    ['packages/renderer/src/fixture.ts', 'node:http'],
    ['packages/renderer/src/fixture.ts', 'vitest'],
    // `display` (`.`) runs in the browser: no Node API, only `fast-png` (ADR-0018, card 1.13).
    ['packages/display/src/fixture.ts', 'node:fs'],
    ['packages/display/src/fixture.ts', 'satori'],
    ['packages/display/src/fixture.ts', 'node:fs/promises'],
    // `display/adapters` (server only): the closed list of ADR-0018 (card 1.13b).
    ['packages/display/src/adapters/file/index.ts', 'node:child_process'],
    ['packages/display/src/adapters/file/index.ts', 'node:http'],
    ['packages/display/src/adapters/file/index.ts', 'sharp'],
    ['packages/display/src/adapters/file/index.ts', 'node:os'],
    ['packages/display/src/adapters/file/index.ts', 'vitest'],
    ['packages/display/src/adapters/file/file.test.ts', 'node:child_process'],
    ['packages/display/src/adapters/file/index.ts', 'node:url'],
    // The HAT (E) adapter (card 3.2): also `node:child_process` and `node:url`, nothing else.
    ['packages/display/src/adapters/hat-e/index.ts', 'node:http'],
    ['packages/display/src/adapters/hat-e/index.ts', 'spi-device'],
    ['packages/display/src/adapters/hat-e/index.ts', 'node:os'],
  ])('%s cannot import %s', async (file, specifier) => {
    expect(await failingRules(file, importOf(specifier))).toEqual([imports]);
  });

  it.each([
    ['packages/types/src/fixture.ts', 'zod'],
    ['packages/types/src/fixture.ts', 'zod/v4'],
    ['packages/capabilities/src/fixture.ts', 'zod'],
    ['packages/sdk/src/provider/fixture.ts', 'zod'],
    ['packages/types/src/fixture.test.ts', 'vitest'],
    ['packages/widgets/src/price/price.test.tsx', 'vitest'],
    ['packages/providers/src/github/github.test.ts', 'vitest'],
    // `renderer`: the closed list of ADR-0018 (ADR-0003 libraries, font file reading).
    ['packages/renderer/src/fixture.ts', 'satori'],
    ['packages/renderer/src/fixture.ts', '@resvg/resvg-js'],
    ['packages/renderer/src/fixture.ts', 'fast-png'],
    ['packages/renderer/src/fixture.ts', 'node:fs/promises'],
    ['packages/renderer/src/fixture.ts', 'node:module'],
    ['packages/renderer/src/fixture.test.ts', 'vitest'],
    ['packages/display/src/fixture.ts', 'fast-png'],
    ['packages/display/src/fixture.test.ts', 'vitest'],
    ['packages/display/src/adapters/file/index.ts', 'node:fs/promises'],
    ['packages/display/src/adapters/file/index.ts', 'node:path'],
    ['packages/display/src/adapters/file/file.test.ts', 'node:os'],
    ['packages/display/src/adapters/file/file.test.ts', 'fast-png'],
    ['packages/display/src/adapters/file/file.test.ts', 'vitest'],
    ['packages/display/src/adapters/hat-e/runner.ts', 'node:child_process'],
    ['packages/display/src/adapters/hat-e/index.ts', 'node:url'],
    ['packages/display/src/adapters/hat-e/index.ts', 'node:fs/promises'],
    ['packages/display/src/adapters/hat-e/runner.test.ts', 'node:os'],
  ])('%s can import %s', async (file, specifier) => {
    expect(await failingRules(file, importOf(specifier))).toEqual([]);
  });

  it('a provider cannot load a module with `require` or `import x = require(...)`', async () => {
    const file = 'packages/providers/src/github/index.ts';
    expect(await failingRules(file, "export const axios = require('axios');")).toContain('no-restricted-globals');
    expect(await failingRules(file, "import axios = require('axios');\nexport const used = axios;")).toContain('no-restricted-syntax');
  });

  it('a provider manifest cannot import its own runtime through `.`', async () => {
    expect(await failingRules('packages/providers/src/github/manifest.ts', importOf('.'))).toContain(imports);
  });
});

describe('every source extension gets the rules', () => {
  it.each(['mts', 'cts', 'mjs', 'cjs', 'js'])('a widget `.%s` file', async (extension) => {
    const file = `packages/widgets/src/price/x.${extension}`;
    expect(await failingRules(file, importOf('node:fs'))).toContain(imports);
    expect(await failingRules(file, importOf('../weather/index.js'))).toContain(boundary);
    expect(await failingRules(file, 'export const t = Date.now();')).toContain('no-restricted-globals');
  });

  it('a provider `manifest.mts` cannot import the provider runtime', async () => {
    expect(await failingRules('packages/providers/src/github/manifest.mts', importOf('@magicdashboard/sdk/provider'))).toContain(boundary);
  });
});
