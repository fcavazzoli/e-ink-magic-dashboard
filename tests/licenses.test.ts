import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkLicenses } from '../tools/licenses/check.ts';

// Card 1.2 (local check, ADR-0018) and card 1.7: each file in an `assets/` folder and in
// packages/fonts has an entry in `licenses.json` with its SPDX id, its origin and its license file.

const repoRoot = join(import.meta.dirname, '..');

let fixture: string;

beforeEach(() => {
  fixture = mkdtempSync(join(tmpdir(), 'licenses-'));
});

afterEach(() => {
  rmSync(fixture, { recursive: true, force: true });
});

/** A copy of the real fonts assets in a temporary repository. */
function copyFontAssets(): string {
  const assets = join(fixture, 'packages/fonts/assets');
  cpSync(join(repoRoot, 'packages/fonts/assets'), assets, { recursive: true });
  return assets;
}

describe('the license check', () => {
  it('passes on the repository', () => {
    expect(checkLicenses(repoRoot)).toEqual([]);
  });

  it('passes on a copy of the font assets', () => {
    copyFontAssets();
    expect(checkLicenses(fixture)).toEqual([]);
  });

  it('fails if the OFL file of the fonts is missing', () => {
    const assets = copyFontAssets();
    rmSync(join(assets, 'OFL.txt'));
    const problems = checkLicenses(fixture);
    expect(problems).toContain('packages/fonts/assets/licenses.json "Inter-Regular.ttf": the license file "OFL.txt" is missing');
    expect(problems).toContain('packages/fonts/assets/licenses.json "Inter-Bold.ttf": the license file "OFL.txt" is missing');
  });

  it('fails if a font file has no entry', () => {
    const assets = copyFontAssets();
    writeFileSync(join(assets, 'Other.ttf'), 'font');
    expect(checkLicenses(fixture)).toEqual(['packages/fonts/assets/Other.ttf: no entry in licenses.json']);
  });

  it('fails if a widget asset folder has no licenses.json', () => {
    const assets = join(fixture, 'packages/widgets/src/price/assets');
    mkdirSync(assets, { recursive: true });
    writeFileSync(join(assets, 'logo.png'), 'png');
    expect(checkLicenses(fixture)).toEqual(['packages/widgets/src/price/assets: no licenses.json for 1 file(s)']);
  });

  it('fails if an entry has no SPDX id or no origin', () => {
    const assets = join(fixture, 'apps/editor/assets');
    mkdirSync(join(assets, 'icons'), { recursive: true });
    writeFileSync(join(assets, 'icons/a.svg'), '<svg/>');
    writeFileSync(join(assets, 'LICENSE'), 'MIT');
    writeFileSync(
      join(assets, 'licenses.json'),
      JSON.stringify({
        'icons/a.svg': { spdx: 'not a license', origin: '', license: 'LICENSE' },
        LICENSE: { spdx: 'MIT', origin: 'own work', license: 'LICENSE' },
      }),
    );
    expect(checkLicenses(fixture)).toEqual([
      'apps/editor/assets/licenses.json "icons/a.svg": "spdx" must be an SPDX license expression',
      'apps/editor/assets/licenses.json "icons/a.svg": "origin" must say where the file comes from',
    ]);
  });

  it('fails if an entry names a file that does not exist', () => {
    const assets = copyFontAssets();
    rmSync(join(assets, 'Inter-Bold.ttf'));
    expect(checkLicenses(fixture)).toEqual(['packages/fonts/assets/licenses.json "Inter-Bold.ttf": the file does not exist']);
  });

  it('fails if a font file of packages/fonts is outside assets/', () => {
    copyFontAssets();
    mkdirSync(join(fixture, 'packages/fonts/src'), { recursive: true });
    writeFileSync(join(fixture, 'packages/fonts/src/Extra.otf'), 'font');
    expect(checkLicenses(fixture)).toEqual([
      'packages/fonts/src/Extra.otf: a font file must be in packages/fonts/assets/ with an entry in licenses.json',
    ]);
  });

  /** An `apps/editor/assets` folder with `logo.png`, `LICENSE` and the given entry for `logo.png`. */
  function editorAssets(logo: Record<string, string>): string {
    const assets = join(fixture, 'apps/editor/assets');
    mkdirSync(assets, { recursive: true });
    writeFileSync(join(assets, 'logo.png'), 'png');
    writeFileSync(join(assets, 'LICENSE'), 'MIT');
    writeFileSync(
      join(assets, 'licenses.json'),
      JSON.stringify({ 'logo.png': logo, LICENSE: { spdx: 'MIT', origin: 'own work', license: 'LICENSE' } }),
    );
    return assets;
  }

  it.each(['UNKNOWN', '(MIT', 'MIT AND', 'mit-license'])('fails if "spdx" is %j', (spdx) => {
    editorAssets({ spdx, origin: 'own work', license: 'LICENSE' });
    expect(checkLicenses(fixture)).toEqual([
      'apps/editor/assets/licenses.json "logo.png": "spdx" must be an SPDX license expression',
    ]);
  });

  it.each(['MIT', 'OFL-1.1', '(MIT OR Apache-2.0)', 'GPL-2.0-only WITH Classpath-exception-2.0'])('accepts "spdx" %j', (spdx) => {
    editorAssets({ spdx, origin: 'own work', license: 'LICENSE' });
    expect(checkLicenses(fixture)).toEqual([]);
  });

  it('fails if "license" names licenses.json', () => {
    editorAssets({ spdx: 'MIT', origin: 'own work', license: 'licenses.json' });
    expect(checkLicenses(fixture)).toEqual([
      'apps/editor/assets/licenses.json "logo.png": "license" must name a license file, not licenses.json',
    ]);
  });

  it('fails if "license" names a file outside the folder', () => {
    writeFileSync(join(fixture, 'package.json'), '{}');
    editorAssets({ spdx: 'MIT', origin: 'own work', license: '../../../package.json' });
    expect(checkLicenses(fixture)).toEqual([
      'apps/editor/assets/licenses.json "logo.png": the license file "../../../package.json" is missing',
    ]);
  });

  it.each(['dist', '.icons', 'node_modules'])('fails if a file in the subfolder %s of an assets folder has no entry', (subfolder) => {
    const assets = editorAssets({ spdx: 'MIT', origin: 'own work', license: 'LICENSE' });
    mkdirSync(join(assets, subfolder));
    writeFileSync(join(assets, subfolder, 'a.svg'), '<svg/>');
    expect(checkLicenses(fixture)).toEqual([`apps/editor/assets/${subfolder}/a.svg: no entry in licenses.json`]);
  });

  it('runs as a script also through a symbolic link', () => {
    const link = join(fixture, 'check.ts');
    symlinkSync(join(repoRoot, 'tools/licenses/check.ts'), link);
    const output = execFileSync(process.execPath, [link], { encoding: 'utf8' });
    expect(output).toBe('License check passed.\n');
  });
});
