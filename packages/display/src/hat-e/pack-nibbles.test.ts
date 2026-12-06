import type { IndexedFrame } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { SPECTRA6, packNibbles } from '../index.js';

const frameOf = (codeAt: (x: number, y: number) => number): IndexedFrame => {
  const indices = new Uint8Array(800 * 480);
  for (let y = 0; y < 480; y++) for (let x = 0; x < 800; x++) indices[y * 800 + x] = codeAt(x, y);
  return { kind: 'indexed', width: 800, height: 480, indices, palette: SPECTRA6 };
};

describe('packNibbles', () => {
  it('packs the codes [0, 1, 2, 3, 5, 6] as 0x01 0x23 0x56: the left pixel in the high nibble', () => {
    const codes = [0, 1, 2, 3, 5, 6];
    const bytes = packNibbles(frameOf((x) => codes[x % 6]!));
    expect([...bytes.subarray(0, 3)]).toEqual([0x01, 0x23, 0x56]);
  });

  it('gives 192,000 bytes for 800×480, with the rows from top to bottom', () => {
    const bytes = packNibbles(frameOf((_x, y) => (y === 479 ? 6 : 1)));
    expect(bytes.length).toBe(192_000);
    expect(bytes[0]).toBe(0x11);
    expect(bytes[192_000 - 400 - 1]).toBe(0x11);
    expect(bytes[192_000 - 400]).toBe(0x66);
  });

  it('refuses a code that does not fit in 4 bits and an index buffer of the wrong length', () => {
    expect(() => packNibbles(frameOf((x, y) => (x === 10 && y === 3 ? 16 : 1)))).toThrow(RangeError);
    const short: IndexedFrame = { kind: 'indexed', width: 800, height: 480, indices: new Uint8Array(10), palette: SPECTRA6 };
    expect(() => packNibbles(short)).toThrow(RangeError);
  });
});
