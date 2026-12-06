import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GenerateError, generateCapability, generateProvider, generateWidget } from '../tools/gen/generate.ts';
import { capabilityIdProblem, duplicateName, hostProblem, identifierOf, pluginIdProblem } from '../tools/gen/names.ts';
import { addCapabilityExport, addToRegistry, addToSnapshot, RegistryError } from '../tools/gen/registry.ts';

// Card 1.36: the registry edits of `pnpm gen`. The proof with a real build is in generators.test.ts.

const widgetRegistry = `import type { AnyWidget, WidgetRegistry } from '@magicdashboard/sdk/widget';
import deviceStatus from './device-status/index.js';
import price from './price/index.js';

// A comment.

export const widgets: readonly AnyWidget[] = [deviceStatus, price];

const byId = new Map(widgets.map((widget) => [widget.id, widget]));
`;

describe('addToRegistry', () => {
  it('puts the import and the entry in alphabetical order, one entry for each line', () => {
    const out = addToRegistry(widgetRegistry, 'widgets', { name: 'gauge', folder: 'gauge' });
    expect(out).toContain(
      "import deviceStatus from './device-status/index.js';\nimport gauge from './gauge/index.js';\nimport price from './price/index.js';\n",
    );
    expect(out).toContain('export const widgets: readonly AnyWidget[] = [\n  deviceStatus,\n  gauge,\n  price,\n];\n\nconst byId');
    expect(out).toContain('// A comment.');
  });

  it('adds a first entry to an empty registry after the last import', () => {
    const empty = "import type { AnyProvider } from '@magicdashboard/sdk/provider';\n\nexport const providers: readonly AnyProvider[] = [];\n";
    expect(addToRegistry(empty, 'providers', { name: 'coingecko', folder: 'coingecko' })).toBe(
      "import type { AnyProvider } from '@magicdashboard/sdk/provider';\nimport coingecko from './coingecko/index.js';\n\nexport const providers: readonly AnyProvider[] = [\n  coingecko,\n];\n",
    );
  });

  it('refuses a plugin that is already there, and an array that does not list the imports', () => {
    expect(() => addToRegistry(widgetRegistry, 'widgets', { name: 'price', folder: 'price' })).toThrow(/already imports/);
    expect(() => addToRegistry(widgetRegistry.replace('[deviceStatus, price]', '[price]'), 'widgets', { name: 'gauge', folder: 'gauge' })).toThrow(/does not list exactly/);
  });

  it('refuses a name that the registry already declares, also when it is not a plugin', () => {
    expect(() => addToRegistry(widgetRegistry, 'widgets', { name: 'byId', folder: 'by-id' })).toThrow(RegistryError);
    expect(() => addToRegistry(widgetRegistry, 'widgets', { name: 'widgets', folder: 'widgets' })).toThrow(/already has the name widgets/);
  });
});

describe('addToSnapshot', () => {
  it('adds an entry in alphabetical order of the id, one entry for each line', () => {
    const json = '{\n  "widgets": [\n    { "id": "price", "version": 1 },\n    { "id": "welcome", "version": 1 }\n  ]\n}\n';
    expect(addToSnapshot(json, 'widgets', { id: 'gauge', version: 1 })).toBe(
      '{\n  "widgets": [\n    { "id": "gauge", "version": 1 },\n    { "id": "price", "version": 1 },\n    { "id": "welcome", "version": 1 }\n  ]\n}\n',
    );
  });

  it('adds the first provider, and refuses an id that is already there', () => {
    const out = addToSnapshot('{\n  "providers": []\n}\n', 'providers', { id: 'demo', provides: ['market.quote'] });
    expect(out).toBe('{\n  "providers": [\n    { "id": "demo", "provides": ["market.quote"] }\n  ]\n}\n');
    expect(() => addToSnapshot(out, 'providers', { id: 'demo', provides: [] })).toThrow(/already has/);
  });

  it('keeps the other properties of the file, in their order', () => {
    const json = '{\n  "$schema": "./snapshot.schema.json",\n  "widgets": [\n    { "id": "price", "version": 1 }\n  ],\n  "migrations": { "price": [1] }\n}\n';
    const out = addToSnapshot(json, 'widgets', { id: 'gauge', version: 1 });
    expect(JSON.parse(out)).toEqual({
      $schema: './snapshot.schema.json',
      widgets: [
        { id: 'gauge', version: 1 },
        { id: 'price', version: 1 },
      ],
      migrations: { price: [1] },
    });
    expect(Object.keys(JSON.parse(out) as object)).toEqual(['$schema', 'widgets', 'migrations']);
  });
});

describe('addCapabilityExport', () => {
  it('puts the export in alphabetical order of the file', () => {
    const index = "export { canonicalJson, defineCapability } from './capability.js';\nexport { deviceInfo } from './device-info.js';\nexport { marketQuote } from './market-quote.js';\n";
    expect(addCapabilityExport(index, { name: 'energyReading', file: 'energy-reading' })).toBe(
      "export { canonicalJson, defineCapability } from './capability.js';\nexport { deviceInfo } from './device-info.js';\nexport { energyReading } from './energy-reading.js';\nexport { marketQuote } from './market-quote.js';\n",
    );
  });

  it('refuses a name that a line with more exports already exports', () => {
    const index = "export { canonicalJson, defineCapability } from './capability.js';\nexport { marketQuote } from './market-quote.js';\n";
    expect(() => addCapabilityExport(index, { name: 'defineCapability', file: 'define-capability' })).toThrow(RegistryError);
  });
});

describe('the names of a generated plugin', () => {
  it('accepts the ids of the existing plugins and refuses ids that cannot be a folder and an identifier', () => {
    for (const id of ['price', 'device-status', 'welcome', 'coingecko']) expect(pluginIdProblem('widget', id)).toBeUndefined();
    for (const id of ['Price', '1price', 'a', 'price-', 'pri--ce', 'pri_ce', 'price.v2']) expect(pluginIdProblem('widget', id)).toBeDefined();
    expect(pluginIdProblem('provider', 'manifest')).toBeDefined();
  });

  it('gives a valid identifier also for a reserved word or a name that is taken', () => {
    expect(identifierOf('device-status')).toBe('deviceStatus');
    expect(identifierOf('delete')).toBe('deletePlugin');
    expect(identifierOf('registry', (name) => name === 'registry')).toBe('registryPlugin');
    expect(identifierOf('registry', () => true)).toBeUndefined();
  });

  it('finds a top-level name that a file declares or exports two times', () => {
    expect(duplicateName("import { a, b as c } from 'x';\nconst d = 1;\nexport const e = 2;\nexport { a };\n")).toBeUndefined();
    expect(duplicateName("import registry from './registry/index.js';\nexport const registry = 1;\n")).toBe('registry');
    expect(duplicateName("import { testWidget } from 'kit';\nimport testWidget from './index.js';\n")).toBe('testWidget');
    expect(duplicateName("export { a, defineCapability } from './a.js';\nexport { defineCapability } from './b.js';\n")).toBe('defineCapability');
  });

  it('checks capability ids and hosts', () => {
    expect(capabilityIdProblem('market.quote')).toBeUndefined();
    expect(capabilityIdProblem('quote')).toBeDefined();
    expect(capabilityIdProblem('Market.Quote')).toBeDefined();
    expect(hostProblem('api.example.com')).toBeUndefined();
    for (const host of ['https://api.example.com', 'api.example.com:443', '127.0.0.1', 'localhost']) expect(hostProblem(host)).toBeDefined();
  });
});

// The generators in a small copy of the files that they read and write (the full proof with a
// build is in generators.test.ts).
const repoRoot = join(import.meta.dirname, '..');
const edited = [
  'packages/widgets/src/index.ts',
  'packages/widgets/plugins.snapshot.json',
  'packages/providers/src/index.ts',
  'packages/providers/plugins.snapshot.json',
  'packages/capabilities/src/index.ts',
];
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gen-unit-'));
  for (const file of edited) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(join(repoRoot, file), join(root, file));
  }
  // The provider generator reads the examples of the built capabilities (turbo builds them before the tests).
  symlinkSync(join(repoRoot, 'packages/capabilities/dist'), join(root, 'packages/capabilities/dist'));
});

afterEach(() => {
  chmodSync(join(root, 'packages/widgets/src/index.ts'), 0o644);
  rmSync(root, { recursive: true, force: true });
});

const read = (file: string) => readFileSync(join(root, file), 'utf8');

describe('the generators and the names that their files already declare', () => {
  it('gives a widget or a provider a name with Plugin when its camel case id is already declared, so no name is declared two times', async () => {
    await generateWidget(root, { id: 'registry' });
    expect(read('packages/widgets/src/index.ts')).toContain("import registryPlugin from './registry/index.js';");
    await generateWidget(root, { id: 'test' });
    // `testWidget` is the kit function that the generated test imports.
    expect(read('packages/widgets/src/test/test.test.ts')).toContain("import testPluginWidget from './index.js';");
    await generateProvider(root, { id: 'providers' });
    expect(read('packages/providers/src/index.ts')).toContain("import providersPlugin from './providers/index.js';");
  });

  it('refuses a capability whose name is already exported or is a name of the templates that import it, and writes nothing', async () => {
    const before = edited.map(read);
    for (const id of ['define.capability', 'snapshot.key', 'rows.of', 'search.of', 'define.widget', 'test.provider']) {
      await expect(generateCapability(root, { id }), id).rejects.toThrow(/already export|already a name/);
      expect(existsSync(join(root, `packages/capabilities/src/${id.replace('.', '-')}.ts`)), id).toBe(false);
    }
    expect(edited.map(read)).toEqual(before);
  });

  it.skipIf(process.getuid?.() === 0)('puts the files back when a write fails, and throws the error of the write', async () => {
    const before = edited.map(read);
    chmodSync(join(root, 'packages/widgets/src/index.ts'), 0o444);
    const error: unknown = await generateWidget(root, { id: 'gauge' }).catch((caught: unknown) => caught);
    expect(error).not.toBeInstanceOf(GenerateError);
    expect((error as NodeJS.ErrnoException).code).toBe('EACCES');
    expect(existsSync(join(root, 'packages/widgets/src/gauge'))).toBe(false);
    expect(edited.map(read)).toEqual(before);
    // The next run is not refused with "already exists".
    chmodSync(join(root, 'packages/widgets/src/index.ts'), 0o644);
    await generateWidget(root, { id: 'gauge' });
    expect(read('packages/widgets/src/index.ts')).toContain("import gauge from './gauge/index.js';");
  });
});
