import { decode, encode } from 'fast-png';

// The pixel comparison of the golden images (card 1.35) [PROPOSED, ADR-0018].

/** An RGBA image: 4 bytes for each pixel, row after row. */
export type RgbaImage = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };

/** The largest part of different pixels that a golden comparison accepts: 0.1 % [PROPOSED, ADR-0018]. */
export const GOLDEN_TOLERANCE = 0.001;

/** The result of a comparison of two images. */
export type ImageComparison =
  | {
      readonly sameSize: true;
      /** The number of pixels with a different value in one or more of the R, G, B and A channels. */
      readonly differentPixels: number;
      readonly totalPixels: number;
      /** `differentPixels / totalPixels`. */
      readonly ratio: number;
      /** `true` when `ratio` is not more than the tolerance. */
      readonly pass: boolean;
      /** The visual diff: the expected image, faded, with each different pixel in red. */
      readonly diff: RgbaImage;
    }
  | { readonly sameSize: false; readonly pass: false; readonly expected: { width: number; height: number }; readonly actual: { width: number; height: number } };

/**
 * Compares two RGBA images pixel by pixel. A pixel is different when one of its four channels has
 * a different value (no threshold for each channel): the tolerance is only the part of the
 * pixels that can be different. Two images of different sizes never pass.
 */
export const compareImages = (expected: RgbaImage, actual: RgbaImage, tolerance: number = GOLDEN_TOLERANCE): ImageComparison => {
  if (expected.width !== actual.width || expected.height !== actual.height) {
    return {
      sameSize: false,
      pass: false,
      expected: { width: expected.width, height: expected.height },
      actual: { width: actual.width, height: actual.height },
    };
  }
  const totalPixels = expected.width * expected.height;
  const diff = new Uint8Array(totalPixels * 4);
  let differentPixels = 0;
  for (let i = 0; i < totalPixels * 4; i += 4) {
    const same =
      expected.rgba[i] === actual.rgba[i] &&
      expected.rgba[i + 1] === actual.rgba[i + 1] &&
      expected.rgba[i + 2] === actual.rgba[i + 2] &&
      expected.rgba[i + 3] === actual.rgba[i + 3];
    if (same) {
      // The expected pixel, faded to a light gray, so that the red pixels are easy to see.
      const gray = Math.round(((expected.rgba[i] ?? 0) + (expected.rgba[i + 1] ?? 0) + (expected.rgba[i + 2] ?? 0)) / 3);
      const faded = 255 - Math.round((255 - gray) * 0.25);
      diff[i] = faded;
      diff[i + 1] = faded;
      diff[i + 2] = faded;
    } else {
      differentPixels++;
      diff[i] = 255;
      diff[i + 1] = 0;
      diff[i + 2] = 0;
    }
    diff[i + 3] = 255;
  }
  const ratio = totalPixels === 0 ? 0 : differentPixels / totalPixels;
  return { sameSize: true, differentPixels, totalPixels, ratio, pass: ratio <= tolerance, diff: { width: expected.width, height: expected.height, rgba: diff } };
};

/** Encodes an RGBA image as an 8-bit RGBA PNG. */
export const encodeRgbaPng = (image: RgbaImage): Uint8Array =>
  encode({ width: image.width, height: image.height, data: image.rgba, channels: 4, depth: 8 });

/** Decodes an 8-bit PNG (RGB or RGBA) to an RGBA image. Other PNG formats throw a `RangeError`. */
export const decodePng = (bytes: Uint8Array): RgbaImage => {
  const png = decode(bytes);
  if (png.depth !== 8 || (png.channels !== 3 && png.channels !== 4)) {
    throw new RangeError(`Only 8-bit RGB or RGBA PNG images are supported (depth ${png.depth}, ${png.channels} channels)`);
  }
  const pixels = png.width * png.height;
  if (png.channels === 4) return { width: png.width, height: png.height, rgba: Uint8Array.from(png.data) };
  const rgba = new Uint8Array(pixels * 4);
  for (let p = 0; p < pixels; p++) {
    rgba[p * 4] = png.data[p * 3] ?? 0;
    rgba[p * 4 + 1] = png.data[p * 3 + 1] ?? 0;
    rgba[p * 4 + 2] = png.data[p * 3 + 2] ?? 0;
    rgba[p * 4 + 3] = 255;
  }
  return { width: png.width, height: png.height, rgba };
};
