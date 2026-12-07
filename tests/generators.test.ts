import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Card 1.36, the proof of `pnpm gen`: the generators run in a copy of the repo in a temporary
// folder (the repo does not change), and the result is built, linted, type-checked and tested
// there with the tools of the repo. A new capability, a widget and a provider of it:
//
// - each one goes into its registry (and its `plugins.snapshot.json`) in alphabetical order with
//   no manual step, and the registry tests (plugin check of card 1.35) pass;
// - the widget passes the widget kit; its golden test fails with `golden-missing` only, because
//   the golden images are made only in the container (`pnpm golden:update`);
// - the provider passes the provider kit with its generated recording.
//
// The copy has the `dist/` folders of the built packages (turbo.json: `//#test` depends on their
// build), the `node_modules/` of each package (relative links) and a link to the root `node_modules/`.

const repoRoot = join(import.meta.dirname, '..');
// Local folders that are not part of the repo: `.claude/` holds the agent worktrees (each with its
// own `node_modules/`, GBs in all), `.pnpm-store/` a project store, `artifacts/` the armv7 tarballs.
// A copy of them makes the copy and its removal slow enough to time out.
const skipped = new Set(['.git', '.turbo', '.dev-data', '.golden-diff', '.preview', 'test-results', 'playwright-report', 'coverage', '.claude', '.pnpm-store', 'artifacts', join('docs', 'research')]);
const node = process.execPath;
const timeoutMs = 300_000;

let copy: string;

type Run = { status: number | null; output: string };
const run = (args: readonly string[], cwd: string = copy, env: NodeJS.ProcessEnv = {}): Run => {
  // The golden test of the new widget must compare (the default mode), whatever the mode of this run.
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  delete childEnv['MAGICDASHBOARD_GOLDEN'];
  const result = spawnSync(node, args, { cwd, encoding: 'utf8', env: childEnv, maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
};
const ok = (result: Run): void => {
  if (result.status !== 0) throw new Error(result.output);
};
/** `tsc` as the scripts of the packages run it: `tsconfig.json` is the typecheck (no output), `tsconfig.build.json` the build. */
const tsc = (project: string) =>
  ok(run([join(copy, 'node_modules/typescript/bin/tsc'), '--project', project, ...(project.endsWith('tsconfig.json') ? ['--noEmit'] : [])]));
const gen = (...args: string[]) => run([join(copy, 'tools/gen/gen.ts'), ...args]);
const read = (path: string) => readFileSync(join(copy, path), 'utf8');

// The registries of the copy also have the plugins of the branch (a contributor PR adds one), so
// the checks look at the order of the generated lines, not at the lines next to them (card 1.37).
/** Each part is in `text`, and each one is after the part before it. */
const expectInOrder = (text: string, parts: readonly string[]): void => {
  expect(parts.filter((part) => !text.includes(part))).toEqual([]);
  const at = parts.map((part) => text.indexOf(part));
  expect(at).toEqual([...at].sort((a, b) => a - b));
};
/** The ids of a `plugins.snapshot.json` list: they are in alphabetical order and include `ids`. */
const expectSnapshotIds = (entries: readonly { id: string }[], ids: readonly string[]): void => {
  const all = entries.map((entry) => entry.id);
  expect(all).toEqual([...all].sort());
  expect(all).toEqual(expect.arrayContaining([...ids]));
};

type VitestReport = { testResults: { assertionResults: { title: string; status: string; failureMessages: string[] }[] }[] };
/** Runs Vitest in one package of the copy, and gives each test with its status. */
const vitest = (pkg: string, ...filters: string[]): VitestReport['testResults'][number]['assertionResults'] => {
  const outFile = join(copy, `vitest-${pkg.replaceAll('/', '-')}.json`);
  run([join(copy, 'node_modules/vitest/vitest.mjs'), 'run', '--reporter=json', `--outputFile=${outFile}`, ...filters], join(copy, pkg));
  if (!existsSync(outFile)) throw new Error(`Vitest wrote no report in ${pkg}`);
  return (JSON.parse(readFileSync(outFile, 'utf8')) as VitestReport).testResults.flatMap((file) => file.assertionResults);
};

beforeAll(() => {
  copy = mkdtempSync(join(tmpdir(), 'gen-proof-'));
  cpSync(repoRoot, copy, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => {
      const path = relative(repoRoot, source);
      return !skipped.has(path) && path !== 'node_modules' && !path.split(sep).includes('.turbo');
    },
  });
  symlinkSync(join(repoRoot, 'node_modules'), join(copy, 'node_modules'));
}, timeoutMs);

afterAll(() => {
  if (copy !== undefined) rmSync(copy, { recursive: true, force: true });
}, timeoutMs);

describe('pnpm gen in a copy of the repo', () => {
  it('makes a capability, a widget and a provider that build, pass the lint and their kits, each in alphabetical order in its registry', () => {
    // A capability: its export goes between `device.info` and `market.quote`.
    const capability = gen('capability', 'energy.reading');
    ok(capability);
    expect(capability.output).toMatch(/review by the maintainer/);
    expectInOrder(read('packages/capabilities/src/index.ts'), [
      "export { deviceInfo } from './device-info.js';\n",
      "export { energyReading } from './energy-reading.js';\n",
      "export { marketQuote } from './market-quote.js';\n",
    ]);
    tsc('packages/capabilities/tsconfig.build.json');

    // A widget of the new capability: between `device-status` and `price`.
    const widget = gen('widget', 'gauge', '--capability', 'energy.reading');
    ok(widget);
    expect(widget.output).toMatch(/pnpm golden:update/);
    expectInOrder(read('packages/widgets/src/index.ts'), [
      "import deviceStatus from './device-status/index.js';\n",
      "import gauge from './gauge/index.js';\n",
      "import price from './price/index.js';\n",
    ]);
    // A widget with the default capability (`market.quote`, a query with values): between `price` and `welcome`.
    ok(gen('widget', 'ticker'));
    expectInOrder(read('packages/widgets/src/index.ts'), ['= [\n', '  deviceStatus,\n', '  gauge,\n', '  price,\n', '  ticker,\n', '  welcome,\n', '];']);
    const widgetSnapshot = JSON.parse(read('packages/widgets/plugins.snapshot.json')) as { widgets: { id: string }[] };
    expect(widgetSnapshot.widgets).toEqual(expect.arrayContaining([{ id: 'gauge', version: 1 }, { id: 'ticker', version: 1 }]));
    expectSnapshotIds(widgetSnapshot.widgets, ['device-status', 'gauge', 'price', 'ticker', 'welcome']);

    // A provider of the new capability.
    const provider = gen('provider', 'energy-meter', '--capability', 'energy.reading', '--host', 'api.energy.example');
    ok(provider);
    expect(read('packages/providers/src/index.ts')).toContain("import energyMeter from './energy-meter/index.js';");
    expect((JSON.parse(read('packages/providers/plugins.snapshot.json')) as { providers: unknown[] }).providers).toEqual(
      expect.arrayContaining([{ id: 'energy-meter', provides: ['energy.reading'] }]),
    );
    expect(read('packages/providers/src/energy-meter/recordings/energy-reading.jsonl')).toContain('"url":"https://api.energy.example/v1/energy.reading"');
    // A provider with the defaults (`market.quote`, `api.example.com`): its recording has the query of the example. It sorts before `energy-meter`.
    ok(gen('provider', 'coin-quotes'));
    expectInOrder(read('packages/providers/src/index.ts'), ['= [\n', '  coinQuotes,\n', '  energyMeter,\n', '];']);
    const providerSnapshot = JSON.parse(read('packages/providers/plugins.snapshot.json')) as { providers: { id: string }[] };
    expect(providerSnapshot.providers).toEqual(
      expect.arrayContaining([
        { id: 'coin-quotes', provides: ['market.quote'] },
        { id: 'energy-meter', provides: ['energy.reading'] },
      ]),
    );
    expectSnapshotIds(providerSnapshot.providers, ['coin-quotes', 'energy-meter']);
    expect(read('packages/providers/src/coin-quotes/recordings/market-quote.jsonl')).toContain('"url":"https://api.example.com/v1/market.quote?symbol=BTC&currency=USD"');

    // They compile and pass the lint of the repo (widget and provider rules, boundaries).
    for (const pkg of ['capabilities', 'widgets', 'providers']) {
      tsc(`packages/${pkg}/tsconfig.json`);
      tsc(`packages/${pkg}/tsconfig.build.json`);
    }
    ok(run([join(copy, 'node_modules/eslint/bin/eslint.js'), 'packages/capabilities', 'packages/widgets', 'packages/providers']));

    // The capability: the examples test of the package checks each exported capability.
    const capabilityTests = vitest('packages/capabilities');
    expect(capabilityTests.filter((test) => test.title.includes('energy.reading')).length).toBeGreaterThan(0);
    expect(capabilityTests.filter((test) => test.status !== 'passed')).toEqual([]);

    // The widgets: the kit and the registry tests pass; only the golden tests fail, with golden-missing.
    const widgetTests = vitest('packages/widgets', 'src/gauge/', 'src/ticker/', 'src/index.test.ts');
    const golden = widgetTests.filter((test) => test.title.includes('golden images'));
    expect(golden.map((test) => test.status)).toEqual(['failed', 'failed']);
    for (const id of ['gauge', 'ticker']) {
      // `golden-missing` writes only `<case>.actual.png` to the diff folder, for each of the six cases.
      expect(existsSync(join(copy, `packages/widgets/src/${id}/__golden__`))).toBe(false);
      expect(readdirSync(join(copy, `.golden-diff/${id}`)).sort()).toEqual(
        ['error', 'full', 'loading', 'minimal', 'stale', 'unbound'].map((name) => `${name}.actual.png`),
      );
    }
    const others = widgetTests.filter((test) => !test.title.includes('golden images'));
    const kitTitle = 'draws each example, size and state without a failure, a missing glyph or a color outside the theme; the migrations pass';
    expect(others.filter((test) => test.title === kitTitle)).toHaveLength(2);
    expect(others.filter((test) => test.status !== 'passed')).toEqual([]);

    // The provider: the provider kit with the generated recording and the registry tests pass.
    const providerTests = vitest('packages/providers', 'src/energy-meter/', 'src/coin-quotes/', 'src/index.test.ts');
    const providerKit = 'gives valid data from its recording, normalizes 401, 429 and a timeout, and requests only its hosts';
    expect(providerTests.filter((test) => test.title === providerKit)).toHaveLength(2);
    expect(providerTests.filter((test) => test.status !== 'passed')).toEqual([]);
  }, timeoutMs);

  it('gives Plugin after the name of a widget or a provider whose camel case id is already declared, and the result compiles and passes the lint', () => {
    ok(gen('widget', 'registry'));
    ok(gen('widget', 'test'));
    ok(gen('provider', 'providers'));
    expect(read('packages/widgets/src/index.ts')).toContain("import registryPlugin from './registry/index.js';");
    expect(read('packages/widgets/src/test/test.test.ts')).toContain("import testPluginWidget from './index.js';");
    expect(read('packages/providers/src/index.ts')).toContain("import providersPlugin from './providers/index.js';");
    for (const pkg of ['widgets', 'providers']) tsc(`packages/${pkg}/tsconfig.json`);
    ok(run([join(copy, 'node_modules/eslint/bin/eslint.js'), 'packages/widgets', 'packages/providers']));
  }, timeoutMs);

  it('writes nothing for a plugin that exists, an unknown capability or an id that is not valid', () => {
    const before = ['packages/widgets/src/index.ts', 'packages/widgets/plugins.snapshot.json', 'packages/providers/src/index.ts'].map(read);
    for (const args of [
      ['widget', 'price'],
      ['widget', 'other', '--capability', 'no.such'],
      ['widget', 'Bad_Id'],
      ['provider', 'manifest'],
      ['provider', 'other', '--host', 'https://x.example'],
      ['capability', 'market.quote'],
      ['capability', 'define.capability'],
      ['capability', 'rows.of'],
      ['widget', 'other', '--unknown-option'],
      ['thing', 'x'],
    ]) {
      const result = gen(...args);
      expect(result.status, args.join(' ')).toBe(2);
    }
    expect(['packages/widgets/src/index.ts', 'packages/widgets/plugins.snapshot.json', 'packages/providers/src/index.ts'].map(read)).toEqual(before);
    expect(existsSync(join(copy, 'packages/widgets/src/other'))).toBe(false);
  }, timeoutMs);

  it.skipIf(process.getuid?.() === 0)('shows an I/O error with its stack (exit 1, not the usage), and leaves no half-made plugin', () => {
    const registry = join(copy, 'packages/widgets/src/index.ts');
    const before = read('packages/widgets/src/index.ts');
    chmodSync(registry, 0o444);
    try {
      const result = gen('widget', 'half-made');
      expect(result.status).toBe(1);
      expect(result.output).toMatch(/EACCES/);
      expect(result.output).toMatch(/\n\s+at /);
      expect(result.output).not.toMatch(/Usage:/);
    } finally {
      chmodSync(registry, 0o644);
    }
    expect(read('packages/widgets/src/index.ts')).toBe(before);
    expect(existsSync(join(copy, 'packages/widgets/src/half-made'))).toBe(false);
  }, timeoutMs);
});
