import type { Frame, IndexedFrame, PaletteEntry, Rgb } from '@magicdashboard/types';

// Quantization of an RGB frame to the panel codes of a small palette, with the dithering of
// ADR-0016 [PROPOSED]:
//
// 1. Direct mapping: a pixel at a Euclidean distance ≤ `directDistance` (8-bit sRGB) from the
//    `nominalRgb` of a palette color maps to the code of the nearest such color (a tie takes the
//    first color in palette order), with no error diffusion. The theme
//    tokens are nominal colors, so text and backgrounds of the theme never get color dots.
//    The error that other pixels push to a direct pixel is dropped there.
// 2. Diffusion: each other pixel goes through Floyd–Steinberg in linear RGB (sRGB decoded
//    with a 256-entry table). The value (with the error it received, clamped to 0..1) takes the
//    palette color with the smallest squared Euclidean distance in linear RGB to its
//    `measuredRgb`; a tie takes the first color in palette order. The rest of the error goes
//    7/16 right, 3/16 down-left, 5/16 down, 1/16 down-right. Scan: rows from top to bottom,
//    each row from left to right (no serpentine). [PROPOSED, ADR-0018]
//
// Pure, no Node API: the editor can run it in the browser.

/** ADR-0016: the distance (Euclidean, 8-bit RGB) under which a pixel maps directly. */
export const DIRECT_MAPPING_DISTANCE = 24;

const srgbToLinear = (value: number): number => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const LINEAR = Float64Array.from({ length: 256 }, (_, value) => srgbToLinear(value));

const linearOf = (rgb: Rgb): readonly [number, number, number] => [LINEAR[rgb[0]]!, LINEAR[rgb[1]]!, LINEAR[rgb[2]]!];

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

export type DitherOptions = {
  /** The distance (Euclidean, 8-bit sRGB) to a `nominalRgb` under which a pixel maps directly. */
  readonly directDistance: number;
};

export const ditherToPalette = (frame: Frame, palette: readonly PaletteEntry[], options: DitherOptions): IndexedFrame => {
  const { width, height, pixels } = frame;
  if (pixels.length !== width * height * 3) {
    throw new RangeError(`toPalette: ${pixels.length} bytes for a ${width}×${height} RGB frame`);
  }
  if (palette.length === 0) throw new RangeError('toPalette: the palette is empty');
  const count = palette.length;
  const codes = Uint8Array.from(palette, (color) => color.index);
  // Flat palettes (3 numbers for each color): no tuple is read or made in the pixel loop.
  const nominal = new Float64Array(count * 3);
  const measured = new Float64Array(count * 3);
  palette.forEach((color, c) => {
    nominal.set(color.nominalRgb, c * 3);
    measured.set(linearOf(color.measuredRgb), c * 3);
  });
  const directSquared = options.directDistance * options.directDistance;

  const indices = new Uint8Array(width * height);
  // The error that each pixel of this row and of the next row receives, 3 channels.
  let current = new Float64Array(width * 3);
  let next = new Float64Array(width * 3);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const r8 = pixels[p * 3]!;
      const g8 = pixels[p * 3 + 1]!;
      const b8 = pixels[p * 3 + 2]!;

      let direct = -1;
      let directBest = directSquared;
      for (let c = 0; c < count; c++) {
        const dr = r8 - nominal[c * 3]!;
        const dg = g8 - nominal[c * 3 + 1]!;
        const db = b8 - nominal[c * 3 + 2]!;
        const distance = dr * dr + dg * dg + db * db;
        if (distance <= directBest && (direct < 0 || distance < directBest)) {
          directBest = distance;
          direct = c;
        }
      }
      if (direct >= 0) {
        indices[p] = codes[direct]!;
        continue;
      }

      const e = x * 3;
      const r = clamp01(LINEAR[r8]! + current[e]!);
      const g = clamp01(LINEAR[g8]! + current[e + 1]!);
      const b = clamp01(LINEAR[b8]! + current[e + 2]!);
      let best = 0;
      let bestDistance = Infinity;
      for (let c = 0; c < count; c++) {
        const distance = (r - measured[c * 3]!) ** 2 + (g - measured[c * 3 + 1]!) ** 2 + (b - measured[c * 3 + 2]!) ** 2;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = c;
        }
      }
      indices[p] = codes[best]!;
      const er = r - measured[best * 3]!;
      const eg = g - measured[best * 3 + 1]!;
      const eb = b - measured[best * 3 + 2]!;
      if (x + 1 < width) {
        current[e + 3]! += (er * 7) / 16;
        current[e + 4]! += (eg * 7) / 16;
        current[e + 5]! += (eb * 7) / 16;
        next[e + 3]! += er / 16;
        next[e + 4]! += eg / 16;
        next[e + 5]! += eb / 16;
      }
      if (x > 0) {
        next[e - 3]! += (er * 3) / 16;
        next[e - 2]! += (eg * 3) / 16;
        next[e - 1]! += (eb * 3) / 16;
      }
      next[e]! += (er * 5) / 16;
      next[e + 1]! += (eg * 5) / 16;
      next[e + 2]! += (eb * 5) / 16;
    }
    [current, next] = [next, current];
    next.fill(0);
  }

  return { kind: 'indexed', width, height, indices, palette };
};
