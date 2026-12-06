import { readdir, readFile } from 'node:fs/promises';
import { z, type AnyWidget } from '@magicdashboard/sdk/widget';
import { bindingSchema } from '@magicdashboard/types';
import type { KitProblem } from './problems.js';

// The migrations of a widget (ADR-0011, "Persistence and evolution of plugins"; card 1.35). A
// fixture is the `{ config, bindings }` of a saved instance of an earlier version, in the file
// `fixtures/v<version>.json` of the widget folder [PROPOSED, ADR-0018].

/** The `{ config, bindings }` of a saved instance of one version of a widget. */
export type MigrationFixture = { readonly config: Record<string, unknown>; readonly bindings: Record<string, unknown> };

/** The fixtures of a widget, by version. */
export type MigrationFixtures = ReadonlyMap<number, MigrationFixture>;

const fixtureSchema = z.object({
  config: z.record(z.string(), z.unknown()),
  bindings: z.record(z.string(), z.unknown()),
});

const fixtureFile = /^v([1-9][0-9]*)\.json$/;

/**
 * Reads the fixtures of the folder `fixtures/` of a widget (`dir` is the widget folder). No
 * folder gives no fixture. A file that does not parse throws: a broken fixture must not hide.
 */
export const readFixtures = async (dir: URL): Promise<MigrationFixtures> => {
  const folder = new URL('fixtures/', dir);
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return new Map();
    throw error;
  }
  const fixtures = new Map<number, MigrationFixture>();
  for (const name of names.sort()) {
    const match = fixtureFile.exec(name);
    if (match === null) continue;
    const file = new URL(name, folder);
    const text = await readFile(file, 'utf8');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new SyntaxError(`The fixture ${file.pathname} is not JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    const parsed = fixtureSchema.safeParse(json);
    if (!parsed.success) throw new TypeError(`The fixture ${file.pathname} is not { config, bindings }: ${parsed.error.message}`);
    fixtures.set(Number(match[1]), parsed.data);
  }
  return fixtures;
};

/**
 * The problems of the migration steps of a widget at version N, without the fixtures: each step
 * `2..N` must exist, and no step is outside `2..N`.
 */
export const checkMigrationSteps = (widget: AnyWidget): KitProblem[] => {
  const problems: KitProblem[] = [];
  const steps = widget.migrations ?? {};
  for (let version = 2; version <= widget.version; version++) {
    if (typeof steps[version] !== 'function') {
      problems.push({ kind: 'missing-migration', case: `v${version}`, detail: `${widget.id} is at version ${widget.version} but has no migrations[${version}]` });
    }
  }
  for (const key of Object.keys(steps)) {
    const version = Number(key);
    if (!Number.isInteger(version) || version < 2 || version > widget.version) {
      problems.push({ kind: 'migration-out-of-range', case: `v${key}`, detail: `${widget.id}: migrations[${key}] is outside 2..${widget.version}` });
    }
  }
  return problems;
};

/** The versions `1..N-1` of a widget at version N that have no fixture. */
export const missingFixtures = (widget: AnyWidget, versions: ReadonlySet<number>): number[] => {
  const missing: number[] = [];
  for (let version = 1; version < widget.version; version++) if (!versions.has(version)) missing.push(version);
  return missing;
};

/** The problems of the migrated `{ config, bindings }` against the current widget. */
const checkMigrated = (widget: AnyWidget, name: string, migrated: { config: unknown; bindings: unknown }): KitProblem[] => {
  const problems: KitProblem[] = [];
  const config = widget.config.safeParse(migrated.config);
  if (!config.success) problems.push({ kind: 'migration-invalid', case: name, detail: `the config does not parse: ${config.error.message}` });
  if (typeof migrated.bindings !== 'object' || migrated.bindings === null || Array.isArray(migrated.bindings)) {
    problems.push({ kind: 'migration-invalid', case: name, detail: 'the bindings are not an object' });
    return problems;
  }
  for (const [slotName, binding] of Object.entries(migrated.bindings)) {
    const slot = widget.data[slotName];
    if (slot === undefined) {
      problems.push({ kind: 'migration-invalid', case: name, detail: `the binding "${slotName}" is not a slot of the widget` });
      continue;
    }
    if (binding === null) continue;
    const items = Array.isArray(binding) ? binding : [binding];
    if (Array.isArray(binding) !== slot.many) {
      problems.push({ kind: 'migration-invalid', case: name, detail: `the binding "${slotName}" must be ${slot.many ? 'a list' : 'one binding'}` });
      continue;
    }
    if (slot.max !== undefined && items.length > slot.max) {
      problems.push({ kind: 'migration-invalid', case: name, detail: `the binding "${slotName}" has ${items.length} items, more than the max of ${slot.max}` });
    }
    for (const item of items) {
      const parsed = bindingSchema.safeParse(item);
      if (!parsed.success) {
        problems.push({ kind: 'migration-invalid', case: name, detail: `the binding "${slotName}" is not valid: ${parsed.error.message}` });
      } else if (!slot.capability.query.safeParse(parsed.data.query).success) {
        problems.push({ kind: 'migration-invalid', case: name, detail: `the query of "${slotName}" is not a query of ${slot.capability.id}` });
      }
    }
  }
  return problems;
};

/**
 * Checks the migrations of a widget with its fixtures: each step `2..N` exists, each version
 * `1..N-1` has a fixture, and each fixture, after the steps from its version to N, gives a
 * config that the schema of the widget accepts and bindings for slots of the widget, each with a
 * query of the capability of the slot. A widget at version 1 needs no fixture.
 */
export const checkMigrations = (widget: AnyWidget, fixtures: MigrationFixtures): KitProblem[] => {
  const problems = checkMigrationSteps(widget);
  for (const version of missingFixtures(widget, new Set(fixtures.keys()))) {
    problems.push({ kind: 'missing-fixture', case: `v${version}`, detail: `${widget.id} is at version ${widget.version} but has no fixtures/v${version}.json` });
  }
  for (const [version, fixture] of fixtures) {
    const name = `fixtures/v${version}.json`;
    if (version >= widget.version) {
      if (version > widget.version) problems.push({ kind: 'migration-invalid', case: name, detail: `the fixture is newer than the widget (version ${widget.version})` });
      continue;
    }
    let state: { config: unknown; bindings: unknown } = { config: fixture.config, bindings: fixture.bindings };
    let failed = false;
    for (let next = version + 1; next <= widget.version && !failed; next++) {
      const step = widget.migrations?.[next];
      if (step === undefined) {
        failed = true;
        break;
      }
      try {
        state = step(structuredClone(state));
      } catch (error) {
        problems.push({ kind: 'migration-failed', case: name, detail: `migrations[${next}] threw: ${error instanceof Error ? error.message : String(error)}` });
        failed = true;
      }
    }
    if (!failed) problems.push(...checkMigrated(widget, name, state));
  }
  return problems;
};
