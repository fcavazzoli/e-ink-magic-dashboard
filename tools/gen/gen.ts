// The plugin generators (card 1.36) [PROPOSED, ADR-0018, row "Plugin generators"]:
//
//   pnpm gen widget <id> [--capability <capability id>]
//   pnpm gen provider <id> [--capability <capability id>] [--host <host>]
//   pnpm gen capability <capability id>
//
// The root script builds `packages/capabilities` first (the provider generator reads the examples
// of the capability). `turbo gen` is not used: `@turbo/gen` depends on `esbuild`, which has an
// install script, and an entry in `allowBuilds` needs a review by the maintainer (ADR-0001).

import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { GenerateError, generateCapability, generateProvider, generateWidget, type GenerateResult } from './generate.ts';
import { RegistryError } from './registry.ts';

const usage = `Usage:
  pnpm gen widget <id> [--capability <capability id>]                   (default capability: market.quote)
  pnpm gen provider <id> [--capability <capability id>] [--host <host>] (default host: api.example.com)
  pnpm gen capability <capability id>                                   (for example weather.forecast)`;

const root = fileURLToPath(new URL('../../', import.meta.url));

/** The options of the command line, or a `GenerateError` with the message of `parseArgs`. */
const parse = (argv: readonly string[]) => {
  try {
    return parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: { capability: { type: 'string' }, host: { type: 'string' } },
    });
  } catch (error) {
    throw new GenerateError(error instanceof Error ? error.message : String(error));
  }
};

const run = async (argv: readonly string[]): Promise<GenerateResult> => {
  const { values, positionals } = parse(argv);
  const [kind, id, ...rest] = positionals;
  if (id === undefined || rest.length > 0) throw new GenerateError('Give one kind and one id.');
  const capability = values.capability === undefined ? {} : { capability: values.capability };
  switch (kind) {
    case 'widget':
      if (values.host !== undefined) throw new GenerateError('--host is only for a provider.');
      return generateWidget(root, { id, ...capability });
    case 'provider':
      return generateProvider(root, { id, ...capability, ...(values.host === undefined ? {} : { host: values.host }) });
    case 'capability':
      if (values.capability !== undefined || values.host !== undefined) throw new GenerateError('A capability takes no option.');
      return generateCapability(root, { id });
    default:
      throw new GenerateError(`Unknown kind "${kind ?? ''}": use widget, provider or capability.`);
  }
};

try {
  const result = await run(process.argv.slice(2));
  for (const file of result.files) process.stdout.write(`wrote ${file}\n`);
  process.stdout.write('\nNext:\n');
  for (const step of result.next) process.stdout.write(`- ${step}\n`);
} catch (error) {
  // A check of the generator, a registry that it cannot edit, or a wrong option of `parseArgs`:
  // the message and the usage, exit 2. Any other error (a bug, an I/O error) is thrown with its
  // stack (exit 1); the generator already put back the files that it changed.
  if (!(error instanceof GenerateError || error instanceof RegistryError)) throw error;
  process.stderr.write(`${error.message}\n\n${usage}\n`);
  process.exitCode = 2;
}
