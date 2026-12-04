import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import opentype from 'opentype.js';
import { describe, expect, it } from 'vitest';

import { characterList, fonts } from '../packages/fonts/src/index.ts';

// Card 1.7 / ADR-0016: the subset fonts of packages/fonts have every character of the list.
// The list is written here again from ADR-0016, so a shorter list in the package cannot pass.

const fontsRoot = join(import.meta.dirname, '../packages/fonts');

function range(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** The character list of ADR-0016. */
const adrCodePoints = [
  ...range(0x0020, 0x007e), // Basic Latin
  ...range(0x00a0, 0x00ff), // Latin-1 Supplement
  ...range(0x0100, 0x017f), // Latin Extended-A
  ...[...'₿°▲▼·…'].map((char) => char.codePointAt(0) ?? 0),
];

/** Inter 4.1 has no glyph for these code points [PROPOSED, ADR-0018]. */
const notInInter = [0x00ad, 0x0149];

const hex = (codePoint: number): string => `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;

function load(path: string): opentype.Font {
  const bytes = readFileSync(join(fontsRoot, path));
  return opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

describe.each(fonts)('font $id ($path)', (font) => {
  const parsed = load(font.path);

  it('is a TrueType file (Satori does not read WOFF2)', () => {
    expect([...readFileSync(join(fontsRoot, font.path)).subarray(0, 4)]).toEqual([0, 1, 0, 0]);
  });

  it('has the family and the weight of its metadata', () => {
    expect(parsed.names.fontFamily['en']).toBe(font.family);
    expect(parsed.tables['os2']?.usWeightClass).toBe(font.weight);
  });

  it('has a glyph for each character of the ADR-0016 list', () => {
    const missing = adrCodePoints
      .filter((codePoint) => !notInInter.includes(codePoint))
      .filter((codePoint) => parsed.charToGlyphIndex(String.fromCodePoint(codePoint)) === 0)
      .map(hex);
    expect(missing).toEqual([]);
  });

  it('has a glyph for each character of the list of the package', () => {
    const listed = [
      ...characterList.ranges.flatMap(([first, last]) => range(first, last)),
      ...[...characterList.symbols].map((char) => char.codePointAt(0) ?? 0),
    ];
    const missing = listed.filter((codePoint) => parsed.charToGlyphIndex(String.fromCodePoint(codePoint)) === 0).map(hex);
    expect(missing).toEqual([]);
  });
});

describe('the character list of the package', () => {
  it('is the ADR-0016 list without the code points that Inter does not have', () => {
    const listed = new Set([
      ...characterList.ranges.flatMap(([first, last]) => range(first, last)),
      ...[...characterList.symbols].map((char) => char.codePointAt(0) ?? 0),
    ]);
    const expected = new Set(adrCodePoints.filter((codePoint) => !notInInter.includes(codePoint)));
    expect([...listed].sort((a, b) => a - b).map(hex)).toEqual([...expected].sort((a, b) => a - b).map(hex));
  });
});
