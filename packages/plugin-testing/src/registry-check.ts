import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { AnyProvider } from '@magicdashboard/sdk/provider';
import { z, type AnyWidget } from '@magicdashboard/sdk/widget';
import { repoRootOf, widgetDirOf } from './golden.js';
import { checkMigrationSteps, missingFixtures, readFixtures, type MigrationFixtures } from './migrations.js';
import type { KitProblem } from './problems.js';

// The plugin check (ADR-0011, "Persistence and evolution of plugins"; card 1.35) [PROPOSED,
// ADR-0018]. The base of the comparison is a committed snapshot of each registry:
// `packages/widgets/plugins.snapshot.json` and `packages/providers/plugins.snapshot.json`. The
// check fails a change that removes a widget or a provider, removes a capability from
// `provides`, or increases `version` without a migration and a fixture of the previous version.
// The snapshot must also be equal to the registry, so each change of a plugin changes the
// snapshot in the same PR. To remove a plugin, the PR removes its entry: that line of the diff is
// where the maintainer gives the explicit approval that ADR-0011 asks for.
//
// Limit: the check cannot enforce that approval. A PR that removes a plugin and its entry in the
// snapshot passes, because the same PR changes the base. Only a review of each change of
// `plugins.snapshot.json` (CODEOWNERS with branch protection, or a CI compare with the merge
// base) enforces it; there is no CI now (card 1.2 is skipped). When a plugin is removed, the
// message does not give the new content of the snapshot, so the check never writes the removal.

export const widgetSnapshotSchema = z.object({ widgets: z.array(z.object({ id: z.string(), version: z.number().int().positive() })) });
export const providerSnapshotSchema = z.object({ providers: z.array(z.object({ id: z.string(), provides: z.array(z.string()) })) });
export type WidgetSnapshot = z.output<typeof widgetSnapshotSchema>;
export type ProviderSnapshot = z.output<typeof providerSnapshotSchema>;

/** The snapshot of a widget registry, in the order of the registry. */
export const widgetSnapshotOf = (widgets: readonly AnyWidget[]): WidgetSnapshot => ({ widgets: widgets.map((widget) => ({ id: widget.id, version: widget.version })) });

/** The snapshot of a provider registry, in the order of the registry. */
export const providerSnapshotOf = (providers: readonly Pick<AnyProvider, 'manifest'>[]): ProviderSnapshot => ({
  providers: providers.map((provider) => ({ id: provider.manifest.id, provides: provider.manifest.provides.map((capability) => capability.id as string) })),
});

/** The problems that only a maintainer can approve. */
const removalKinds: ReadonlySet<KitProblem['kind']> = new Set(['widget-removed', 'version-decreased', 'provider-removed', 'capability-removed']);

/**
 * The snapshot is not equal to the registry. For an addition or a new version the message gives
 * the content to write; after a removal it does not, because the removal needs the approval of
 * the maintainer (ADR-0011).
 */
const outdated = (file: string, expected: unknown, problems: readonly KitProblem[]): KitProblem => ({
  kind: 'snapshot-outdated',
  case: file,
  detail: problems.some((problem) => removalKinds.has(problem.kind))
    ? `${file} is not equal to the registry, and a plugin, a version or a capability of it was removed: a maintainer must approve the removal (ADR-0011) before its entry changes in ${file}`
    : `${file} is not equal to the registry. If the change is intended, write this content in it: ${JSON.stringify(expected)}`,
});

/**
 * Compares a widget registry with its snapshot: a widget of the snapshot that is not in the
 * registry, a version lower than in the snapshot, and (for each widget) a migration step `2..N`
 * or a fixture of a version `1..N-1` that does not exist are problems; then the snapshot must be
 * equal to the registry.
 */
export const checkWidgetRegistry = (
  snapshot: WidgetSnapshot,
  widgets: readonly AnyWidget[],
  fixtureVersions: (widget: AnyWidget) => ReadonlySet<number>,
  file = 'plugins.snapshot.json',
): KitProblem[] => {
  const problems: KitProblem[] = [];
  const byId = new Map(widgets.map((widget) => [widget.id, widget]));
  for (const entry of snapshot.widgets) {
    const widget = byId.get(entry.id);
    if (widget === undefined) problems.push({ kind: 'widget-removed', case: entry.id, detail: `the widget ${entry.id} (version ${entry.version}) is not in the registry` });
    else if (widget.version < entry.version) problems.push({ kind: 'version-decreased', case: entry.id, detail: `version ${widget.version} is lower than ${entry.version}` });
  }
  for (const widget of widgets) {
    problems.push(...checkMigrationSteps(widget));
    for (const version of missingFixtures(widget, fixtureVersions(widget))) {
      problems.push({ kind: 'missing-fixture', case: `${widget.id} v${version}`, detail: `${widget.id} is at version ${widget.version} but has no fixtures/v${version}.json` });
    }
  }
  const expected = widgetSnapshotOf(widgets);
  if (JSON.stringify(expected) !== JSON.stringify(snapshot)) problems.push(outdated(file, expected, problems));
  return problems;
};

/**
 * Compares a provider registry with its snapshot: a provider of the snapshot that is not in the
 * registry, and a capability of its `provides` that the provider does not provide now, are
 * problems; then the snapshot must be equal to the registry.
 */
export const checkProviderRegistry = (snapshot: ProviderSnapshot, providers: readonly Pick<AnyProvider, 'manifest'>[], file = 'plugins.snapshot.json'): KitProblem[] => {
  const problems: KitProblem[] = [];
  const current = providerSnapshotOf(providers);
  const byId = new Map(current.providers.map((entry) => [entry.id, entry]));
  for (const entry of snapshot.providers) {
    const provider = byId.get(entry.id);
    if (provider === undefined) {
      problems.push({ kind: 'provider-removed', case: entry.id, detail: `the provider ${entry.id} is not in the registry` });
      continue;
    }
    for (const capability of entry.provides) {
      if (!provider.provides.includes(capability)) problems.push({ kind: 'capability-removed', case: entry.id, detail: `${entry.id} does not provide ${capability} any more` });
    }
  }
  if (JSON.stringify(current) !== JSON.stringify(snapshot)) problems.push(outdated(file, current, problems));
  return problems;
};

const packageFile = (path: string): URL => new URL(path, repoRootOf(pathToFileURL(`${process.cwd()}/`)));

/** Reads `packages/widgets/plugins.snapshot.json` and checks the registry `widgets` with it and with the fixtures of each widget. */
export const testWidgetRegistry = async (
  widgets: readonly AnyWidget[],
  options: { snapshotFile?: URL; fixturesOf?: (widget: AnyWidget) => Promise<MigrationFixtures> } = {},
): Promise<KitProblem[]> => {
  const file = options.snapshotFile ?? packageFile('packages/widgets/plugins.snapshot.json');
  const snapshot = widgetSnapshotSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  const fixturesOf = options.fixturesOf ?? ((widget: AnyWidget) => readFixtures(widgetDirOf(widget)));
  const versions = new Map<string, ReadonlySet<number>>();
  for (const widget of widgets) versions.set(widget.id, new Set((await fixturesOf(widget)).keys()));
  return checkWidgetRegistry(snapshot, widgets, (widget) => versions.get(widget.id) ?? new Set(), 'packages/widgets/plugins.snapshot.json');
};

/** Reads `packages/providers/plugins.snapshot.json` and checks the registry `providers` with it. */
export const testProviderRegistry = async (providers: readonly Pick<AnyProvider, 'manifest'>[], options: { snapshotFile?: URL } = {}): Promise<KitProblem[]> => {
  const file = options.snapshotFile ?? packageFile('packages/providers/plugins.snapshot.json');
  const snapshot = providerSnapshotSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  return checkProviderRegistry(snapshot, providers, 'packages/providers/plugins.snapshot.json');
};
