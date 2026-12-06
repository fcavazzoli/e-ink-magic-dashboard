import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { capabilityFileOf, capabilityIdProblem, camelCaseOf, declaredNames, duplicateName, hostProblem, identifierOf, pluginIdProblem, titleOf } from './names.ts';
import { addCapabilityExport, addToRegistry, addToSnapshot } from './registry.ts';
import {
  capabilityFile,
  providerIndex,
  providerManifest,
  providerTest,
  providerUrlOf,
  widgetElement,
  widgetIndex,
  widgetTest,
  type ProviderTemplate,
  type WidgetTemplate,
} from './templates.ts';

// The plugin generators (card 1.36) [PROPOSED, ADR-0018, row "Plugin generators"]. Each one makes
// the folder or the file of a plugin from a template and adds it to its registry and to its
// `plugins.snapshot.json`, in alphabetical order. It writes nothing when a check fails, and it
// puts the files back when a write fails. `root` is the repo root, so the proof can run them in a
// copy of the repo.

/** What a generator did: the files that it wrote or changed (from the root), and the next steps for the person. */
export type GenerateResult = { readonly files: readonly string[]; readonly next: readonly string[] };

export class GenerateError extends Error {}

const fail = (message: string | undefined): void => {
  if (message !== undefined) throw new GenerateError(message);
};

/** A generated TypeScript file that declares a name two times does not compile: the generator refuses it. */
const checkNames = (files: Readonly<Record<string, string>>): void => {
  for (const [path, content] of Object.entries(files)) {
    const name = path.endsWith('.ts') ? duplicateName(content) : undefined;
    if (name !== undefined) throw new GenerateError(`The generated ${path} would declare ${name} two times: use a different id`);
  }
};

/**
 * Writes the files that the generator made (all of them are made and checked before the first
 * write). If a write fails (for example EACCES or ENOSPC), it puts back the files that it changed,
 * removes the files and folders that it made, and throws the error again.
 */
const writeAll = async (root: string, files: Readonly<Record<string, string>>): Promise<string[]> => {
  checkNames(files);
  const before: [string, string | undefined][] = [];
  const folders: string[] = [];
  try {
    for (const [path, content] of Object.entries(files)) {
      const file = join(root, path);
      before.push([file, existsSync(file) ? await readFile(file, 'utf8') : undefined]);
      const folder = await mkdir(join(file, '..'), { recursive: true });
      if (folder !== undefined) folders.push(folder);
      await writeFile(file, content);
    }
  } catch (error) {
    for (const [file, content] of before.reverse()) {
      await (content === undefined ? rm(file, { force: true }) : writeFile(file, content)).catch(() => undefined);
    }
    for (const folder of folders.reverse()) await rm(folder, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  return Object.keys(files);
};

/** The export name of a capability in `packages/capabilities/src/index.ts`, or an error. */
const capabilityExportOf = async (root: string, capabilityId: string): Promise<string> => {
  fail(capabilityIdProblem(capabilityId));
  const name = camelCaseOf(capabilityId);
  const index = await readFile(join(root, 'packages/capabilities/src/index.ts'), 'utf8');
  if (!index.includes(`export { ${name} } from './${capabilityFileOf(capabilityId)}.js';`)) {
    throw new GenerateError(`The capability ${capabilityId} does not exist: packages/capabilities/src/index.ts has no export ${name} (make it with \`pnpm gen capability ${capabilityId}\`)`);
  }
  return name;
};

export type WidgetOptions = { readonly id: string; readonly capability?: string };

/**
 * `pnpm gen widget <id> [--capability <id>]`: `packages/widgets/src/<id>/` (`index.ts`,
 * `element.ts`, `<id>.test.ts`), the registry `packages/widgets/src/index.ts` and the snapshot
 * `packages/widgets/plugins.snapshot.json` (version 1). The default capability is `market.quote`.
 * It makes no golden images: they are made only in the container (`pnpm golden:update`).
 */
export const generateWidget = async (root: string, options: WidgetOptions): Promise<GenerateResult> => {
  const { id } = options;
  fail(pluginIdProblem('widget', id));
  const folder = `packages/widgets/src/${id}`;
  if (existsSync(join(root, folder))) throw new GenerateError(`${folder} already exists`);
  const capabilityId = options.capability ?? 'market.quote';
  const capabilityExport = await capabilityExportOf(root, capabilityId);
  const registryFile = 'packages/widgets/src/index.ts';
  const snapshotFile = 'packages/widgets/plugins.snapshot.json';
  const registrySource = await readFile(join(root, registryFile), 'utf8');
  const taken = declaredNames(registrySource).locals;
  const templateOf = (name: string): WidgetTemplate => ({ id, name, title: titleOf(id), capabilityId, capabilityExport });
  const name = identifierOf(id, (candidate) => taken.includes(candidate) || duplicateName(widgetTest(templateOf(candidate))) !== undefined);
  if (name === undefined) throw new GenerateError(`The name of the widget ${id} is already declared in ${registryFile} or in the generated test: use a different id`);
  const template = templateOf(name);
  const registry = addToRegistry(registrySource, 'widgets', { name, folder: id });
  const snapshot = addToSnapshot(await readFile(join(root, snapshotFile), 'utf8'), 'widgets', { id, version: 1 });
  const files = await writeAll(root, {
    [`${folder}/index.ts`]: widgetIndex(template),
    [`${folder}/element.ts`]: widgetElement(),
    [`${folder}/${id}.test.ts`]: widgetTest(template),
    [registryFile]: registry,
    [snapshotFile]: snapshot,
  });
  return {
    files,
    next: [
      `Make the golden images of ${id} in the container: pnpm golden:update (Docker). Until then its golden test fails with golden-missing. Commit ${folder}/__golden__/.`,
      `Change ${folder}/index.ts to draw your widget, then: pnpm --filter @magicdashboard/widgets test ${id}, pnpm preview ${id}.`,
    ],
  };
};

export type ProviderOptions = { readonly id: string; readonly capability?: string; readonly host?: string };

type CapabilityRuntime = {
  readonly query: { parse(value: unknown): unknown };
  readonly examples: { readonly full: unknown; readonly query?: unknown };
};

/** The response header that marks a recording that `pnpm gen` made, not `pnpm record`. A reviewer of a provider PR looks for it. */
export const SYNTHETIC_HEADER = 'x-magicdashboard-synthetic';

/**
 * One recording line for the generated fetch function, from the `full` example of the capability
 * (the built `packages/capabilities/dist/`). It is a placeholder, not a response of a service: its
 * response has the header `SYNTHETIC_HEADER`, and `pnpm record` replaces the file with a real
 * response [PROPOSED, ADR-0018, row "Plugin generators"].
 */
const exampleRecording = async (root: string, template: Pick<ProviderTemplate, 'host' | 'capabilityId' | 'capabilityExport'>): Promise<string> => {
  const dist = join(root, 'packages/capabilities/dist/index.js');
  if (!existsSync(dist)) throw new GenerateError('packages/capabilities is not built: run `pnpm gen` (it builds it first)');
  const module = (await import(pathToFileURL(dist).href)) as Record<string, CapabilityRuntime | undefined>;
  const capability = module[template.capabilityExport];
  if (capability === undefined) throw new GenerateError(`The built capabilities have no ${template.capabilityExport}: run \`pnpm gen\` (it builds them first)`);
  let query: unknown;
  try {
    query = capability.query.parse(capability.examples.query ?? {});
  } catch {
    throw new GenerateError(`The query of ${template.capabilityId} needs a value and the capability has no examples.query`);
  }
  const url = new URL(providerUrlOf(template));
  for (const [key, value] of Object.entries(query as Record<string, unknown>)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') url.searchParams.append(key, String(value));
  }
  const line = {
    request: { method: 'GET', url: url.href },
    response: {
      status: 200,
      headers: {
        'content-type': 'application/json',
        [SYNTHETIC_HEADER]: `made by pnpm gen from examples.full of ${template.capabilityId}, not a response of the service: replace it with pnpm record`,
      },
      body: JSON.stringify(capability.examples.full),
    },
  };
  return `${JSON.stringify(line)}\n`;
};

/**
 * `pnpm gen provider <id> [--capability <id>] [--host <host>]`: `packages/providers/src/<id>/`
 * (`manifest.ts`, `index.ts`, `<id>.test.ts`, `recordings/<capability file>.jsonl`), the registry
 * `packages/providers/src/index.ts` and the snapshot `packages/providers/plugins.snapshot.json`.
 * The defaults: `market.quote` and `api.example.com`.
 */
export const generateProvider = async (root: string, options: ProviderOptions): Promise<GenerateResult> => {
  const { id } = options;
  fail(pluginIdProblem('provider', id));
  const host = options.host ?? 'api.example.com';
  fail(hostProblem(host));
  const folder = `packages/providers/src/${id}`;
  if (existsSync(join(root, folder))) throw new GenerateError(`${folder} already exists`);
  const capabilityId = options.capability ?? 'market.quote';
  const capabilityExport = await capabilityExportOf(root, capabilityId);
  const recording = `${capabilityFileOf(capabilityId)}.jsonl`;
  const template = { id, title: titleOf(id), host, capabilityId, capabilityExport, recording };
  const registryFile = 'packages/providers/src/index.ts';
  const snapshotFile = 'packages/providers/plugins.snapshot.json';
  const registrySource = await readFile(join(root, registryFile), 'utf8');
  const taken = declaredNames(registrySource).locals;
  const name = identifierOf(id, (candidate) => taken.includes(candidate));
  if (name === undefined) throw new GenerateError(`The name of the provider ${id} is already declared in ${registryFile}: use a different id`);
  const registry = addToRegistry(registrySource, 'providers', { name, folder: id });
  const snapshot = addToSnapshot(await readFile(join(root, snapshotFile), 'utf8'), 'providers', { id, provides: [capabilityId] });
  const files = await writeAll(root, {
    [`${folder}/manifest.ts`]: providerManifest(template),
    [`${folder}/index.ts`]: providerIndex(template),
    [`${folder}/${id}.test.ts`]: providerTest(template),
    [`${folder}/recordings/${recording}`]: await exampleRecording(root, template),
    [registryFile]: registry,
    [snapshotFile]: snapshot,
  });
  return {
    files,
    next: [
      `Write the real request in ${folder}/index.ts and the real hosts, quota and auth in ${folder}/manifest.ts.`,
      `${folder}/recordings/${recording} is a placeholder made from an example (its response has the header ${SYNTHETIC_HEADER}), not a response of the service. Before the PR, record real responses: pnpm record ${id} (the credential comes from an environment variable or a file and is redacted). Then: pnpm --filter @magicdashboard/providers test ${id}.`,
    ],
  };
};

export type CapabilityOptions = { readonly id: string };

/**
 * `pnpm gen capability <id>`: `packages/capabilities/src/<id with - for .>.ts` and its export in
 * `packages/capabilities/src/index.ts`. The examples test of the package checks each exported
 * capability, so the new one is tested with no new test file.
 */
export const generateCapability = async (root: string, options: CapabilityOptions): Promise<GenerateResult> => {
  const { id } = options;
  fail(capabilityIdProblem(id));
  const file = capabilityFileOf(id);
  const path = `packages/capabilities/src/${file}.ts`;
  if (existsSync(join(root, path))) throw new GenerateError(`${path} already exists`);
  const name = camelCaseOf(id);
  const indexFile = 'packages/capabilities/src/index.ts';
  const index = addCapabilityExport(await readFile(join(root, indexFile), 'utf8'), { name, file });
  // The widgets and the providers of the capability import its name next to the names of their
  // templates (for example `defineWidget`, `rowsOf`, `searchOf`): it must not be one of them.
  const provider = { id: 'example', title: 'Example', host: 'api.example.com', capabilityId: id, capabilityExport: name, recording: `${file}.jsonl` };
  const users: Record<string, string> = {
    'a generated widget': widgetIndex({ id: 'example', name: 'example', title: 'Example', capabilityId: id, capabilityExport: name }),
    'a generated provider manifest': providerManifest(provider),
    'a generated provider': providerIndex(provider),
    'a generated provider test': providerTest(provider),
  };
  for (const [user, content] of Object.entries(users)) {
    if (duplicateName(content) !== undefined) throw new GenerateError(`The capability name ${name} is already a name of ${user}: use a different id`);
  }
  const files = await writeAll(root, { [path]: capabilityFile({ id, name }), [indexFile]: index });
  return {
    files,
    next: [
      `A new capability needs a review by the maintainer before it is merged (AGENTS.md): ${id} is NOT APPROVED until then. Say so in the PR.`,
      `Write the query, the data and the examples in ${path}. After the review, a change must only add; an incompatible change is a new capability.`,
    ],
  };
};
