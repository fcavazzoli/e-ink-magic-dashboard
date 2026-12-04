// Makes the subset fonts of packages/fonts from the static TTF files of the official Inter
// release (ADR-0016). Run it on a development computer, not on the Pi:
//
//   pnpm fonts:subset <folder with Inter-Regular.ttf and Inter-Bold.ttf>
//
// The source folder is `extras/ttf/` of `Inter-4.1.zip` from
// https://github.com/rsms/inter/releases/tag/v4.1. The character list is in
// packages/fonts/src/index.ts. After a run, update the origin in packages/fonts/assets/licenses.json
// if the release changed.

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import subsetFont from 'subset-font';

import { characterList, fonts } from '../../packages/fonts/src/index.ts';

const packageRoot = join(import.meta.dirname, '../../packages/fonts');

/** The text that contains each character of the list one time. */
function subsetText(): string {
  const codePoints: number[] = [];
  for (const [first, last] of characterList.ranges) {
    for (let codePoint = first; codePoint <= last; codePoint++) codePoints.push(codePoint);
  }
  return String.fromCodePoint(...codePoints) + characterList.symbols;
}

async function main(sourceDir: string): Promise<void> {
  const text = subsetText();
  for (const font of fonts) {
    const fileName = font.path.slice(font.path.lastIndexOf('/') + 1);
    const source = await readFile(join(sourceDir, fileName));
    // TrueType output: Satori reads TTF, OTF and WOFF, not WOFF2. All layout features stay
    // (for example `tnum`). The `.notdef` outline stays, so a missing glyph shows as a box.
    const subset = await subsetFont(source, text, { targetFormat: 'sfnt', notdefOutline: true });
    await writeFile(join(packageRoot, font.path), subset);
    console.log(`${font.path}: ${source.length} → ${subset.length} bytes`);
  }
}

const sourceDir = process.argv[2];
if (sourceDir === undefined) {
  console.error('Usage: pnpm fonts:subset <folder with the static Inter TTF files>');
  process.exitCode = 1;
} else {
  await main(sourceDir);
}
