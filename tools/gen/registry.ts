// Text edits of the registries for the plugin generators (card 1.36) [PROPOSED, ADR-0018, row
// "Plugin generators"]. Each function takes the content of a file and gives the new content, or
// throws a `RegistryError` with a message for the user. The order is the order of
// `Array.prototype.sort` on the ids, the same order that the registry tests check.

import { declaredNames } from './names.ts';

/** A registry file that the generator cannot edit: a message for the user. */
export class RegistryError extends Error {}

/** One plugin of a registry: its identifier and its folder (the id). */
export type RegistryEntry = { readonly name: string; readonly folder: string };

const pluginImport = /^import (\w+) from '\.\/([a-z0-9-]+)\/index\.js';$/;

const byKey = <T>(key: (item: T) => string) => (a: T, b: T): number => {
  const [ka, kb] = [key(a), key(b)];
  return ka < kb ? -1 : ka > kb ? 1 : 0;
};

/**
 * Adds a plugin to a registry file (`packages/widgets/src/index.ts`, `packages/providers/src/index.ts`):
 * one `import <name> from './<folder>/index.js';` line and one entry of the array `arrayName`, both
 * in alphabetical order of the folder. The array is written with one entry for each line, so two
 * PRs that add two plugins do not change the same line (ADR-0011).
 */
export const addToRegistry = (source: string, arrayName: string, entry: RegistryEntry): string => {
  const lines = source.split('\n');
  const importIndexes = lines.flatMap((line, index) => (pluginImport.test(line) ? [index] : []));
  const entries: RegistryEntry[] = importIndexes.map((index) => {
    const match = pluginImport.exec(lines[index] as string) as RegExpExecArray;
    return { name: match[1] as string, folder: match[2] as string };
  });
  if (entries.some((item) => item.folder === entry.folder)) throw new RegistryError(`The registry already imports ./${entry.folder}/index.js`);
  if (entries.some((item) => item.name === entry.name) || declaredNames(source).locals.includes(entry.name)) {
    throw new RegistryError(`The registry already has the name ${entry.name}`);
  }
  const first = importIndexes[0];
  const last = importIndexes.at(-1);
  if (first !== undefined && last !== undefined && last - first + 1 !== importIndexes.length) {
    throw new RegistryError('The plugin imports of the registry are not one block of lines: put them together, then run the generator again');
  }

  // The array: `export const <arrayName>: <type> = [ ... ];`, on one line or on more lines.
  const start = lines.findIndex((line) => new RegExp(`^export const ${arrayName}\\b[^=]*= \\[`).test(line));
  if (start === -1) throw new RegistryError(`The registry has no line "export const ${arrayName}: ... = [`);
  const end = lines.findIndex((line, index) => index >= start && line.trimEnd().endsWith('];'));
  if (end === -1) throw new RegistryError(`The array ${arrayName} of the registry has no end "];"`);
  const head = (lines[start] as string).slice(0, (lines[start] as string).indexOf('= [') + 3);
  const body = lines.slice(start, end + 1).join('\n');
  const listed = body
    .slice(body.indexOf('= [') + 3, body.lastIndexOf('];'))
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  const imported = entries.map((item) => item.name);
  if (JSON.stringify([...listed].sort()) !== JSON.stringify([...imported].sort())) {
    throw new RegistryError(`The array ${arrayName} (${listed.join(', ')}) does not list exactly the imported plugins (${imported.join(', ')})`);
  }

  const all = [...entries, entry].sort(byKey((item) => item.folder));
  const importLines = all.map((item) => `import ${item.name} from './${item.folder}/index.js';`);
  const arrayLines = [head, ...all.map((item) => `  ${item.name},`), '];'];

  const out = [...lines];
  out.splice(start, end - start + 1, ...arrayLines);
  if (first !== undefined) {
    out.splice(first, importIndexes.length, ...importLines);
  } else {
    // No plugin yet: the imports go after the last import of the file.
    const lastImport = out.reduce((found, line, index) => (line.startsWith('import ') ? index : found), -1);
    out.splice(lastImport + 1, 0, ...importLines);
  }
  return out.join('\n');
};

const capabilityExport = /^export \{ (\w+) \} from '\.\/([a-z0-9-]+)\.js';$/;

/**
 * Adds `export { <name> } from './<file>.js';` to `packages/capabilities/src/index.ts`, in
 * alphabetical order of the file among the lines of this form (one capability each).
 */
export const addCapabilityExport = (source: string, entry: { readonly name: string; readonly file: string }): string => {
  const lines = source.split('\n');
  const indexes = lines.flatMap((line, index) => (capabilityExport.test(line) ? [index] : []));
  const entries = indexes.map((index) => {
    const match = capabilityExport.exec(lines[index] as string) as RegExpExecArray;
    return { name: match[1] as string, file: match[2] as string };
  });
  const exported = [...declaredNames(source).exports, ...declaredNames(source).locals];
  if (entries.some((item) => item.file === entry.file) || exported.includes(entry.name)) {
    throw new RegistryError(`The capabilities already export ${entry.name} or ./${entry.file}.js`);
  }
  const first = indexes[0];
  const last = indexes.at(-1);
  if (first === undefined || last === undefined) throw new RegistryError('packages/capabilities/src/index.ts has no line "export { <capability> } from \'./<file>.js\';"');
  if (last - first + 1 !== indexes.length) throw new RegistryError('The capability exports of packages/capabilities/src/index.ts are not one block of lines');
  const all = [...entries, entry].sort(byKey((item) => item.file));
  lines.splice(first, indexes.length, ...all.map((item) => `export { ${item.name} } from './${item.file}.js';`));
  return lines.join('\n');
};

/** One entry of a `plugins.snapshot.json`. */
export type SnapshotEntry = { readonly id: string } & Readonly<Record<string, unknown>>;

/** `{ "id": "price", "version": 1 }`: the format of the committed snapshots. */
const entryLine = (entry: SnapshotEntry): string =>
  `{ ${Object.entries(entry)
    .map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`)
    .join(', ')} }`;

/**
 * Adds an entry to a `plugins.snapshot.json` (`{ "<key>": [entries], ... }`), in alphabetical
 * order of the id, one entry for each line. The other properties of the file stay, in their
 * order. Only an addition: an id that is already there throws, because a change of an entry needs
 * a migration or the approval of the maintainer (card 1.35).
 */
export const addToSnapshot = (json: string, key: 'widgets' | 'providers', entry: SnapshotEntry): string => {
  const parsed = JSON.parse(json) as Record<string, unknown>;
  const list = parsed[key];
  if (!Array.isArray(list)) throw new RegistryError(`The snapshot has no array "${key}"`);
  const entries = list as SnapshotEntry[];
  if (entries.some((item) => item.id === entry.id)) throw new RegistryError(`The snapshot already has the ${key.slice(0, -1)} ${entry.id}`);
  const all = [...entries, entry].sort(byKey((item) => item.id));
  const properties = Object.entries(parsed).map(([name, value]) =>
    name === key
      ? `  ${JSON.stringify(key)}: [${all.length === 0 ? '' : `\n${all.map((item) => `    ${entryLine(item)}`).join(',\n')}\n  `}]`
      : `  ${JSON.stringify(name)}: ${JSON.stringify(value, null, 2).replaceAll('\n', '\n  ')}`,
  );
  return `{\n${properties.join(',\n')}\n}\n`;
};
