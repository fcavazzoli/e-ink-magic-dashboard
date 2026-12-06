import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// Card 1.31: the editor bundle does not include the provider runtime [PROPOSED, ADR-0018, row
// "Editor bundle without the provider runtime"]. The lint already stops an import of the runtime
// from the editor (`tests/lint/boundaries.test.ts`, row `editor`); this test reads the production
// build (`apps/editor/dist`, made by `vite build`) and also finds a runtime that arrives through a
// dependency. The bundle is minified, so the test looks for string literals of `sdk/provider`
// (messages that a minifier keeps), not for identifiers. `turbo test` builds the editor first
// (`turbo.json`, `//#test`).

const repoRoot = join(import.meta.dirname, '..');

/** The text of each `.js` file in a folder (not recursive). */
async function scripts(dir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    throw new Error(`${dir} does not exist: run \`pnpm turbo test\` (it builds the editor and the sdk first)`);
  }
  return Promise.all(names.filter((name) => name.endsWith('.js')).map((name) => readFile(join(dir, name), 'utf8')));
}

// String literals of the provider runtime that a minifier keeps. A bundler takes only the code that
// is used, so there is one marker for each part: the `name` of the `ProviderError` class (each
// error, the runner and the mocks), the check of `defineProvider` (each provider) and a message of
// `slotError` (the runner). Only `packages/sdk/src/provider` has them.
const runtimeMarkers = ['ProviderError', 'fetch must have one function for each capability of provides', 'The service rejected the credential.'];

describe('the production bundle of the editor', () => {
  it('the markers are in the built provider runtime (so the test can find the runtime)', async () => {
    const runtime = (await scripts(join(repoRoot, 'packages/sdk/dist/provider'))).join('\n');
    for (const marker of runtimeMarkers) expect(runtime).toContain(marker);
  });

  it('has the provider selector (so the test reads the bundle of this code)', async () => {
    const bundle = (await scripts(join(repoRoot, 'apps/editor/dist/assets'))).join('\n');
    expect(bundle).toContain('Connections are not available yet (ADR-0006 is pending).');
  });

  it.each(runtimeMarkers)('does not include the provider runtime: %s', async (marker) => {
    const bundle = (await scripts(join(repoRoot, 'apps/editor/dist/assets'))).join('\n');
    expect(bundle).not.toContain(marker);
  });
});
