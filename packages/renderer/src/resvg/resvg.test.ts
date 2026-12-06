import { describe, expect, it } from 'vitest';
import { decode } from 'fast-png';
import { composeFrame } from '../compose.js';
import { loadFonts } from '../fonts.js';
import { encodePng } from '../png.js';

describe('encodePng', () => {
  it('encodes an 800×480 RGB PNG with the pixels of the frame', () => {
    const frame = composeFrame([], [9, 99, 199]);
    const png = decode(encodePng(frame));
    expect([png.width, png.height, png.channels, png.depth]).toEqual([800, 480, 3, 8]);
    expect([...png.data.slice(0, 3)]).toEqual([9, 99, 199]);
  });
});

describe('loadFonts', () => {
  it('loads the two Inter files of packages/fonts as TrueType', async () => {
    const fonts = await loadFonts();
    expect(fonts.map(({ id, family, weight }) => [id, family, weight])).toEqual([
      ['inter-400', 'Inter', 400],
      ['inter-700', 'Inter', 700],
    ]);
    for (const font of fonts) expect(font.data.readUInt32BE(0)).toBe(0x00010000);
  });
});
