import { themeTokens, type Frame, type Rgb } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { SPECTRA6, ditherToPalette, hatE, spectra6Theme } from '../index.js';

const W = 800;
const H = 480;

const frameOf = (rgbAt: (x: number, y: number) => Rgb): Frame => {
  const pixels = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [r, g, b] = rgbAt(x, y);
      pixels.set([r, g, b], (y * W + x) * 3);
    }
  }
  return { kind: 'rgb', width: W, height: H, pixels };
};

const hexRgb = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;

const codeOf = (name: 'black' | 'white' | 'yellow' | 'red' | 'blue' | 'green'): number =>
  ({ black: 0, white: 1, yellow: 2, red: 3, blue: 5, green: 6 })[name];

const linear = (value: number): number => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

describe('hatE.toPalette (ADR-0016 dithering)', () => {
  it('maps each nominal color of the palette to its panel code', () => {
    const indexed = hatE.toPalette(frameOf((x) => SPECTRA6[x % 6]!.nominalRgb));
    expect([...indexed.indices.subarray(0, 6)]).toEqual([0, 1, 2, 3, 5, 6]);
    expect(indexed.palette).toBe(SPECTRA6);
  });

  it('draws text in theme colors with no color dots: anti-aliased edges within 24 map directly', () => {
    // Stripes of each theme token, with small offsets (≤ 24 in RGB) as anti-aliasing makes.
    const tokens = themeTokens.map((token) => hexRgb(spectra6Theme.colors[token]));
    const offsets: readonly Rgb[] = [[0, 0, 0], [13, 13, 13], [-13, -13, -13], [20, 0, 0], [0, -24, 0]];
    const clamp = (v: number) => Math.min(255, Math.max(0, v));
    const indexed = hatE.toPalette(
      frameOf((x, y) => {
        const base = tokens[Math.floor(x / 10) % tokens.length]!;
        const offset = offsets[y % offsets.length]!;
        return [clamp(base[0] + offset[0]), clamp(base[1] + offset[1]), clamp(base[2] + offset[2])];
      }),
    );
    for (let y = 0; y < H; y += 7) {
      for (let x = 0; x < W; x += 3) {
        const base = tokens[Math.floor(x / 10) % tokens.length]!;
        const expected = SPECTRA6.find((entry) => entry.nominalRgb.every((v, k) => v === base[k]))!.index;
        expect(indexed.indices[y * W + x]).toBe(expected);
      }
    }
  });

  it('keeps a white area pure white next to a gradient: the gradient error does not reach it', () => {
    const indexed = hatE.toPalette(frameOf((x, y) => (x < 400 ? [Math.floor((x * 255) / 399), 128, Math.floor((y * 255) / 479)] : [255, 255, 255])));
    for (let y = 0; y < H; y++) {
      for (let x = 400; x < W; x++) expect(indexed.indices[y * W + x]).toBe(codeOf('white'));
    }
    const gradientCodes = new Set<number>();
    for (let y = 0; y < H; y++) for (let x = 0; x < 400; x++) gradientCodes.add(indexed.indices[y * W + x]!);
    expect(gradientCodes.size).toBeGreaterThanOrEqual(4);
  });

  it('dithers a mid gray to black and white at the proportion of its linear light', () => {
    const gray = 128;
    const indexed = hatE.toPalette(frameOf(() => [gray, gray, gray]));
    let white = 0;
    let blackOrWhite = 0;
    for (const code of indexed.indices) {
      if (code === codeOf('white')) white++;
      if (code === codeOf('white') || code === codeOf('black')) blackOrWhite++;
    }
    expect(blackOrWhite / indexed.indices.length).toBeGreaterThan(0.95);
    expect(white / indexed.indices.length).toBeCloseTo(linear(gray), 1);
  });

  it('dithers a color that is not in the palette (orange) with red and yellow, not one flat color', () => {
    const indexed = hatE.toPalette(frameOf(() => [255, 128, 0]));
    const counts = new Map<number, number>();
    for (const code of indexed.indices) counts.set(code, (counts.get(code) ?? 0) + 1);
    expect((counts.get(codeOf('red')) ?? 0) / indexed.indices.length).toBeGreaterThan(0.2);
    expect((counts.get(codeOf('yellow')) ?? 0) / indexed.indices.length).toBeGreaterThan(0.2);
  });

  it('gives only panel codes of the palette, and the same codes for the same frame', () => {
    const image = (x: number, y: number): Rgb => [(x * 7 + y) % 256, (x * y) % 256, (y * 3) % 256];
    const first = hatE.toPalette(frameOf(image));
    const second = hatE.toPalette(frameOf(image));
    expect(new Set(first.indices)).toEqual(new Set([0, 1, 2, 3, 5, 6]));
    expect(first.indices).toEqual(second.indices);
  });

  it('maps a pixel within the direct distance of two colors to the nearer one, not the first one', () => {
    // A is 35 from the pixel and B is 25: both are within 40, and B is nearer.
    const palette = [
      { index: 0, nominalRgb: [100, 100, 100] as Rgb, measuredRgb: [100, 100, 100] as Rgb },
      { index: 1, nominalRgb: [160, 100, 100] as Rgb, measuredRgb: [160, 100, 100] as Rgb },
    ];
    const indexed = ditherToPalette(frameOf(() => [135, 100, 100]), palette, { directDistance: 40 });
    expect(new Set(indexed.indices)).toEqual(new Set([1]));
  });

  it('refuses an RGB buffer of the wrong length', () => {
    expect(() => hatE.toPalette({ kind: 'rgb', width: W, height: H, pixels: new Uint8Array(10) })).toThrow(RangeError);
  });
});
