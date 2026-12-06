import { describe, expect, it } from 'vitest';

import { failingRules } from './lint.js';

// Card 1.4: the lint rules other than the dependency table. Each fixture is a virtual file
// at the path that the rule is about.

const widget = 'packages/widgets/src/price/index.tsx';
const provider = 'packages/providers/src/coingecko/index.ts';
const manifest = 'packages/providers/src/coingecko/manifest.ts';

describe('a widget is a pure function (ADR-0011)', () => {
  it('passes when it uses only its props', async () => {
    const code = `
      export const Price = ({ data, ctx, assets }) => (
        <div style={{ display: 'flex' }}>
          <span>{String(data.value.price)}</span>
          <span>{ctx.now === null ? '' : ctx.now.toISOString()}</span>
          <img src={assets.local('logo.png')} width={32} height={32} />
        </div>
      );
    `;
    expect(await failingRules(widget, code)).toEqual([]);
  });

  it.each([
    ['`Date`', 'export const year = (iso) => new Date(iso).getFullYear();', 'no-restricted-globals'],
    ['`Date.now()`', 'export const now = () => Date.now();', 'no-restricted-globals'],
    ['`fetch`', "export const load = () => fetch('https://example.com');", 'no-restricted-globals'],
    ['`globalThis.fetch`', "export const load = () => globalThis.fetch('https://example.com');", 'no-restricted-properties'],
    ['`process`', 'export const home = () => process.env.HOME;', 'no-restricted-globals'],
    ['`fs`', "import { readFileSync } from 'fs';\nexport const read = () => readFileSync('x');", 'no-restricted-imports'],
    ['`node:fs`', "import { readFileSync } from 'node:fs';\nexport const read = () => readFileSync('x');", 'no-restricted-imports'],
    ['`import()`', "export const load = () => import('node:fs');", 'no-restricted-syntax'],
    ['`Intl`', "export const now = () => new Intl.DateTimeFormat('en').format();", 'no-restricted-globals'],
    ['`Math.random()`', 'export const pick = () => Math.random();', 'no-restricted-properties'],
    ['`performance.now()`', 'export const t = () => performance.now();', 'no-restricted-globals'],
    [
      '`dangerouslySetInnerHTML`',
      'export const Html = ({ data }) => <div dangerouslySetInnerHTML={{ __html: data.value.html }} />;',
      'no-restricted-syntax',
    ],
  ])('fails when it uses %s', async (_name, code, rule) => {
    expect(await failingRules(widget, code)).toContain(rule);
  });
});

describe('the time comes from the injected `Clock` (AGENTS.md rule 13)', () => {
  it.each([
    'packages/core/src/coordinator/transition.ts',
    'apps/server/src/scheduler/scheduler.ts',
    'apps/editor/src/canvas.tsx',
    'packages/renderer/src/render.ts',
    'apps/server/src/scheduler/scheduler.test.ts',
    provider,
    manifest,
  ])('`Date.now()`, `new Date()` and `Date()` fail in %s', async (file) => {
    for (const code of [
      'export const t = Date.now();',
      'export const t = new Date();',
      'export const t = Date();',
      'export const t = globalThis.Date.now();',
      'export const t = new globalThis.Date();',
      'const now = Date.now;\nexport const t = now();',
      "export const t = Date['now']();",
    ]) {
      expect(await failingRules(file, code), code).toEqual(['no-restricted-syntax']);
    }
  });

  it('`new Date()` fails in a widget, together with the ban on `Date`', async () => {
    expect(await failingRules(widget, 'export const t = new Date();')).toEqual(['no-restricted-syntax', 'no-restricted-globals']);
  });

  it('the `Clock` implementation can read the time', async () => {
    const code = 'export const wallNow = () => new Date();\nexport const ms = () => Date.now();';
    expect(await failingRules('apps/server/src/clock/system-clock.ts', code)).toEqual([]);
  });

  it('the render context of the editor canvas can read the time, and only its file (card 1.29)', async () => {
    const code = 'export const now = () => new Date();';
    expect(await failingRules('apps/editor/src/clock.ts', code)).toEqual([]);
    expect(await failingRules('apps/editor/src/canvas/clock.ts', code)).toEqual(['no-restricted-syntax']);
  });

  it('a `Date` made from a known value is not the current time and passes', async () => {
    const code = 'export const at = (ms: number) => new Date(ms).toISOString();\nexport const parse = (iso: string) => Date.parse(iso);';
    expect(await failingRules('apps/server/src/api/format.ts', code)).toEqual([]);
  });
});

describe('a provider uses only the `http` that it receives (ADR-0011)', () => {
  it('passes with the injected `http`', async () => {
    const code = "export const fetchQuote = async ({ http }) => http.get('https://api.example.com/quote');";
    expect(await failingRules(provider, code)).toEqual([]);
  });

  it.each([
    ["fetch('https://api.example.com')", 'no-restricted-globals'],
    ["globalThis.fetch('https://api.example.com')", 'no-restricted-properties'],
    ['new XMLHttpRequest()', 'no-restricted-globals'],
    ["import('undici')", 'no-restricted-syntax'],
  ])('fails with %s', async (call, rule) => {
    expect(await failingRules(provider, `export const load = () => ${call};`)).toEqual([rule]);
  });
});

describe('a provider `manifest.ts` has no network code', () => {
  it('passes with `sdk/manifest` only', async () => {
    const code = "import { defineProviderManifest } from '@magicdashboard/sdk/manifest';\nexport default defineProviderManifest({ id: 'coingecko' });";
    expect(await failingRules(manifest, code)).toEqual([]);
  });

  it.each([
    ["import { request } from 'undici';", 'no-restricted-imports'],
    ["import { get } from 'node:https';", 'no-restricted-imports'],
    ["import { client } from './client.js';", 'no-restricted-imports'],
    ["import { client } from './lib/client.js';", 'no-restricted-imports'],
    ["import { createHttp } from '@magicdashboard/sdk/provider';", 'boundaries/dependencies'],
  ])('fails with %s', async (statement, rule) => {
    const name = /import \{ (\w+) \}/.exec(statement)?.[1];
    expect(await failingRules(manifest, `${statement}\nexport const used = ${name};`)).toEqual([rule]);
  });

  it('fails with `import()` of network code', async () => {
    expect(await failingRules(manifest, "export const load = () => import('undici');")).toEqual(['no-restricted-syntax']);
  });

  it('fails with a global `fetch`', async () => {
    expect(await failingRules(manifest, "export const load = () => fetch('https://example.com');")).toEqual(['no-restricted-globals']);
  });
});

describe('custom rule: the `src` of a widget image comes from `assets` (magicdashboard/widget-asset-src)', () => {
  const rule = 'magicdashboard/widget-asset-src';
  const component = (jsx: string) => `export const W = ({ assets, data, props }) => ${jsx};`;

  it.each([
    ["<img src={assets.local('logo.png')} />"],
    ['<img src={assets.resolve(data.value.logo)} />'],
    ["<img src={assets.resolve(data.value.logo) ?? assets.local('placeholder.png')} />"],
    ["<img src={data.ok ? assets.resolve(data.value.logo) : assets.local('placeholder.png')} />"],
    ["<img src={props.assets.local('logo.png')} />"],
    ["<svg><image href={assets.local('logo.png')} width={8} height={8} /></svg>"],
    ["<div style={{ backgroundImage: `url(${assets.local('bg.png')})` }} />"],
    ["<div style={{ backgroundImage: `url(\"${assets.resolve(data.value.bg)}\")` }} />"],
  ])('passes: %s', async (jsx) => {
    expect(await failingRules(widget, component(jsx))).not.toContain(rule);
  });

  it.each([
    ['a literal', "<img src='https://example.com/logo.png' />"],
    ['a literal in braces', "<img src={'https://example.com/logo.png'} />"],
    ['a value from the data', '<img src={data.value.logo} />'],
    ['a concatenation', "<img src={'https://cdn.example.com/' + data.value.logo} />"],
    ['a template string', '<img src={`https://cdn.example.com/${data.value.logo}`} />'],
    ['a string added to the result', "<img src={assets.local('logo.png') + '?v=2'} />"],
    ['a fallback that is not from assets', "<img src={assets.resolve(data.value.logo) ?? 'https://example.com/x.png'} />"],
    ['a different method of assets', '<img src={assets.raw(data.value.logo)} />'],
    ['spread props', '<img {...data.value.image} />'],
    ['a remote `srcSet`', "<img srcSet='https://example.com/x.png 1x' />"],
    ['a remote SVG `<image href>`', "<svg><image href='https://example.com/x.png' /></svg>"],
    ['a remote SVG `<image xlinkHref>`', "<svg><image xlinkHref={data.value.logo} /></svg>"],
    ['a remote SVG `<image xlink:href>`', "<svg><image xlink:href='https://example.com/x.png' /></svg>"],
    ['spread props on `<image>`', '<svg><image {...data.value.image} /></svg>'],
    ['a literal `url()`', "<div style={{ backgroundImage: 'url(https://example.com/bg.png)' }} />"],
    ['a concatenated `url()`', "<div style={{ backgroundImage: 'url(' + assets.local('bg.png') + ')' }} />"],
    ['a template `url()` with data', '<div style={{ backgroundImage: `url(${data.value.bg})` }} />'],
    ['a template `url()` with other text', "<div style={{ backgroundImage: `url(https://cdn/${assets.local('bg.png')})` }} />"],
  ])('fails with %s', async (_name, jsx) => {
    expect(await failingRules(widget, component(jsx))).toContain(rule);
  });

  it('fails with a variable, because the value is not the direct result of the call', async () => {
    const code = "export const W = ({ assets }) => { const logo = assets.local('logo.png'); return <img src={logo} />; };";
    expect(await failingRules(widget, code)).toEqual([rule]);
  });

  it('applies only to widgets', async () => {
    const code = "export const Preview = () => <img src='/api/assets/abc' />;";
    expect(await failingRules('apps/editor/src/preview.tsx', code)).toEqual([]);
  });
});

describe('the loopback client of the provider http is only for tests (card 1.17)', () => {
  const loopbackImport = "import { createLoopbackHttpClient } from '../http/loopback.js';\nexport const make = createLoopbackHttpClient;\n";
  const modeImport = "import { makeHttpClient } from '../http/client.js';\nexport const make = makeHttpClient;\n";

  it.each([
    ['apps/server/src/scheduler/scheduler.ts', loopbackImport],
    ['apps/server/src/scheduler/scheduler.ts', modeImport],
    ['apps/server/scripts/record.ts', loopbackImport.replace('../http/', '../src/http/')],
  ])('fails in %s', async (file, code) => {
    expect(await failingRules(file, code)).toContain('no-restricted-imports');
  });

  it.each([
    ['apps/server/src/scheduler/scheduler.test.ts', loopbackImport],
    ['apps/server/src/http/http-client.ts', modeImport.replace('../http/', './')],
    [
      'apps/server/src/scheduler/scheduler.ts',
      "import { HTTP_TIMEOUT_MS } from '../http/client.js';\nexport const ms = HTTP_TIMEOUT_MS;\n",
    ],
  ])('passes in %s', async (file, code) => {
    expect(await failingRules(file, code)).not.toContain('no-restricted-imports');
  });

  it.each([
    ['apps/server/src/scheduler/scheduler.ts', "export const load = () => import('../http/loopback.js');\n"],
    ['apps/server/src/scheduler/scheduler.ts', "export const load = () => import('../http/client.js');\n"],
    ['apps/server/src/scheduler/scheduler.ts', "const name = '../http/loopback.js';\nexport const load = () => import(name);\n"],
    ['apps/server/src/clock/system-clock.ts', "export const load = () => import('../http/loopback.js');\n"],
    ['apps/server/scripts/record.ts', "export const load = () => import('../src/http/loopback.js');\n"],
  ])('an import() fails in %s', async (file, code) => {
    expect(await failingRules(file, code)).toContain('no-restricted-syntax');
  });

  it.each([
    ['apps/server/src/scheduler/scheduler.test.ts', "export const load = () => import('../http/loopback.js');\n"],
    ['apps/server/src/scheduler/scheduler.ts', "export const load = () => import('../http/http-client.js');\n"],
  ])('an import() passes in %s', async (file, code) => {
    expect(await failingRules(file, code)).not.toContain('no-restricted-syntax');
  });
});
