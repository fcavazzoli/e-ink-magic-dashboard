import { join } from 'node:path';

import { ESLint, type Linter } from 'eslint';

// Lints a fixture with the real eslint.config.js of the repo, as if the code were in
// `filePath` (relative to the repo root). The file does not have to exist: the boundary
// rules classify each file and each import by its path (tools/eslint/resolver.cjs).

const repoRoot = join(import.meta.dirname, '..', '..');
const eslint = new ESLint({ cwd: repoRoot });

export async function lint(filePath: string, code: string): Promise<Linter.LintMessage[]> {
  const [result] = await eslint.lintText(code, { filePath: join(repoRoot, filePath) });
  if (!result) throw new Error(`ESLint returned no result for ${filePath}`);
  return result.messages;
}

/** The ids of the rules that report a problem, in order, without repetitions. */
export async function failingRules(filePath: string, code: string): Promise<string[]> {
  const messages = await lint(filePath, code);
  return [...new Set(messages.map((message) => message.ruleId ?? `fatal: ${message.message}`))];
}

/** A module that imports `specifier` and uses the import, so no other rule reports. */
export const importOf = (specifier: string): string =>
  `import { value } from '${specifier}';\nexport const used = value;\n`;

export const typeImportOf = (specifier: string): string =>
  `import type { Value } from '${specifier}';\nexport type Used = Value;\n`;
