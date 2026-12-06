import { describe, expect, it } from 'vitest';
import type { Rasterize } from './rasterize.js';
import { resvgRasterize } from './resvg/index.js';
import { createResvgWasmRasterize } from './resvg-wasm/index.js';
import { sharpRasterize } from './sharp/index.js';

// Card 1.40: the three implementations of the rasterize port give the same contract, so the
// benchmark compares only their cost (ADR-0003).

const svg = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`;

// The last value is the accepted difference of a color channel after the alpha conversion: the
// two resvg engines round it (`unpremultiply`), so the value is exact; librsvg of sharp rounds it
// down ([127, 63, 31, 128]).
const implementations: readonly [string, () => Promise<Rasterize>, number][] = [
  ['@resvg/resvg-js', () => Promise.resolve(resvgRasterize), 0],
  ['@resvg/resvg-wasm', createResvgWasmRasterize, 0],
  ['sharp', () => Promise.resolve(sharpRasterize), 1],
];

describe.each(implementations)('rasterize with %s', (_name, make, tolerance) => {
  it('gives straight-alpha RGBA bytes of the size of the SVG', async () => {
    const rasterize = await make();
    // A mid-tone color: premultiplied alpha would give [64, 32, 16, 128].
    const rgba = await rasterize(svg(3, 2, '<rect width="3" height="2" fill="#804020" fill-opacity="0.5"/>'), 3, 2);
    expect(rgba.length).toBe(3 * 2 * 4);
    expect(rgba[3]).toBe(128);
    for (const [channel, expected] of [128, 64, 32].entries()) expect(Math.abs((rgba[channel] as number) - expected)).toBeLessThanOrEqual(tolerance);
  });

  it('gives opaque pixels with their exact color', async () => {
    const rasterize = await make();
    const rgba = await rasterize(svg(4, 4, '<rect width="2" height="4" fill="#ff0000"/><rect x="2" width="2" height="4" fill="#0000ff"/>'), 4, 4);
    expect([...rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
    expect([...rgba.slice(12, 16)]).toEqual([0, 0, 255, 255]);
  });

  it('rejects an SVG that is not of the expected size', async () => {
    const rasterize = await make();
    await expect(Promise.resolve().then(() => rasterize(svg(3, 2, ''), 4, 2))).rejects.toThrow(RangeError);
  });

  it('draws an SVG `<text>`', async () => {
    const rasterize = await make();
    const rgba = await rasterize(svg(40, 20, '<text x="0" y="15" font-size="16" font-family="Inter" fill="#000">Hi</text>'), 40, 20);
    expect(rgba.some((byte, i) => i % 4 === 3 && byte > 0)).toBe(true);
  });
});
