import { describe, expect, it } from 'vitest';
import { decode } from 'fast-png';
import { composeFrame } from '../compose.js';
import { loadFonts } from '../fonts.js';
import { encodePng } from '../png.js';
import { resvgRasterize } from './index.js';

const svg = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`;

describe('resvgRasterize', () => {
  it('gives straight-alpha RGBA bytes of the size of the SVG', () => {
    // A mid-tone color: premultiplied alpha would give [64, 32, 16, 128].
    const rgba = resvgRasterize(svg(3, 2, '<rect width="3" height="2" fill="#804020" fill-opacity="0.5"/>'), 3, 2);
    expect(rgba.length).toBe(3 * 2 * 4);
    expect([...rgba.slice(0, 4)]).toEqual([128, 64, 32, 128]);
  });

  it('throws when the SVG is not of the expected size', () => {
    expect(() => resvgRasterize(svg(3, 2, ''), 4, 2)).toThrow(RangeError);
  });

  it('draws an SVG `<text>` with the fonts of packages/fonts, without system fonts', () => {
    const rgba = resvgRasterize(svg(40, 20, '<text x="0" y="15" font-size="16" font-family="Inter" fill="#000">Hi</text>'), 40, 20);
    expect(rgba.some((byte, i) => i % 4 === 3 && byte > 0)).toBe(true);
  });
});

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
