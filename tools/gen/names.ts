// Names of a generated plugin (card 1.36) [PROPOSED, ADR-0018, row "Plugin generators"]: the id
// that the user gives, the folder or file name and the identifier in the generated code.

/**
 * A widget or provider id: lowercase letters, digits and `-`, 2 to 40 characters, starting with a
 * letter, no `--` and no `-` at the end. Stricter than `defineProviderManifest` (it also accepts
 * a digit first): the id is also the folder and, in camel case, an identifier.
 */
const pluginIdPattern = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){1,39}$/;

/** A capability id: two or more segments of lowercase letters and digits, separated by `.` (`market.quote`). */
const capabilityIdPattern = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/;

/** A host of `manifest.hosts`: the same rule as `defineProviderManifest` (a DNS name with a letter in the last label). */
const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const hostPattern = new RegExp(`^(?=.{1,253}$)${label}(?:\\.${label})*\\.(?=[a-z0-9-]*[a-z])${label}$`);

/** Words that are not valid as a variable name. */
const reservedWords = new Set(
  (
    'await break case catch class const continue debugger default delete do else enum export extends false finally for function if ' +
    'implements import in instanceof interface let new null package private protected public return static super switch this throw ' +
    'true try typeof var void while with yield arguments eval undefined'
  ).split(' '),
);

/** `device-status` → `deviceStatus`, `market.quote` → `marketQuote`. */
export const camelCaseOf = (id: string): string => id.replace(/[-.]([a-z0-9])/g, (_match, char: string) => char.toUpperCase());

/**
 * The identifier of a widget or a provider in the registry: the camel case id, or with `Plugin`
 * after it if that is a reserved word or `isTaken` (a name that the files of the generator already
 * declare). `undefined` if both are taken.
 */
export const identifierOf = (id: string, isTaken: (name: string) => boolean = () => false): string | undefined => {
  const name = camelCaseOf(id);
  return [name, `${name}Plugin`].find((candidate) => !reservedWords.has(candidate) && !isTaken(candidate));
};

/** The names of a list of an `import { ... }` or `export { ... }`: the name after `as`, without `type`. */
const listNames = (list: string): string[] =>
  list
    .split(',')
    .map((item) => item.trim().replace(/^type\s+/, ''))
    .filter((item) => item !== '')
    .map((item) => (item.split(/\s+as\s+/).at(-1) as string).trim());

/**
 * The top-level names of a TypeScript file of the generators (a registry, a template), each one as
 * often as it is declared: `locals` (imports and declarations at the start of a line) and `exports`
 * (the names of `export { ... }` and of the exported declarations). It reads only the forms that
 * these files use: one import or export for each line.
 */
export const declaredNames = (source: string): { readonly locals: string[]; readonly exports: string[] } => {
  const locals: string[] = [];
  const exports: string[] = [];
  for (const line of source.split('\n')) {
    const defaultImport = /^import (?:type )?(\w+)(?:\s*,\s*\{([^}]*)\})? from /.exec(line);
    if (defaultImport !== null) {
      locals.push(defaultImport[1] as string, ...listNames(defaultImport[2] ?? ''));
      continue;
    }
    const namedImport = /^import (?:type )?\{([^}]*)\} from /.exec(line);
    if (namedImport !== null) {
      locals.push(...listNames(namedImport[1] as string));
      continue;
    }
    const namespaceImport = /^import \* as (\w+) from /.exec(line);
    if (namespaceImport !== null) {
      locals.push(namespaceImport[1] as string);
      continue;
    }
    const exportList = /^export (?:type )?\{([^}]*)\}/.exec(line);
    if (exportList !== null) {
      exports.push(...listNames(exportList[1] as string));
      continue;
    }
    const declaration = /^(export )?(?:declare )?(?:const|let|var|function\*?|async function|class|type|interface|enum) (\w+)/.exec(line);
    if (declaration !== null) {
      locals.push(declaration[2] as string);
      if (declaration[1] !== undefined) exports.push(declaration[2] as string);
    }
  }
  return { locals, exports };
};

/** The first top-level name that `source` declares or exports two times, or `undefined`. */
export const duplicateName = (source: string): string | undefined => {
  const { locals, exports } = declaredNames(source);
  for (const names of [locals, exports]) {
    const found = names.find((name, index) => names.indexOf(name) !== index);
    if (found !== undefined) return found;
  }
  return undefined;
};

/** `demo-gauge` → `Demo gauge`: the first name of a plugin, which the author changes. */
export const titleOf = (id: string): string => {
  const words = id.split(/[-.]/).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The file of a capability in `packages/capabilities/src/`, without `.ts`: `market.quote` → `market-quote`. */
export const capabilityFileOf = (capabilityId: string): string => capabilityId.replaceAll('.', '-');

/** A message, or `undefined` for a valid widget or provider id. */
export const pluginIdProblem = (kind: 'widget' | 'provider', id: string): string | undefined => {
  if (!pluginIdPattern.test(id)) {
    return `"${id}" is not a valid ${kind} id: use 2 to 40 lowercase letters, digits and single "-", starting with a letter (for example "demo-gauge")`;
  }
  if (kind === 'provider' && id === 'manifest') return '"manifest" is not a valid provider id: it is the folder of the `./manifest` entry of `providers` (ADR-0018)';
  return undefined;
};

/** A message, or `undefined` for a valid capability id. */
export const capabilityIdProblem = (id: string): string | undefined =>
  capabilityIdPattern.test(id) ? undefined : `"${id}" is not a valid capability id: use two or more lowercase words separated by "." (for example "weather.current")`;

/** A message, or `undefined` for a valid host. */
export const hostProblem = (host: string): string | undefined =>
  hostPattern.test(host) ? undefined : `"${host}" is not a host name: no scheme, port, path, wildcard or IP address (for example "api.example.com")`;
