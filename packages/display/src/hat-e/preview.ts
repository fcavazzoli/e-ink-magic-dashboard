import type { Frame, IndexedFrame } from '@magicdashboard/types';
import { encodeFramePng } from '../file-profile.js';

/**
 * The RGB image of an `IndexedFrame`: each panel code is painted with the `measuredRgb` of its
 * palette entry (equal to `nominalRgb` until card 0.5), so the preview is as near as possible
 * to the real panel (ADR-0012; ADR-0018, row "`hat-e` preview as PNG"). A code that is not in
 * the palette throws a `RangeError`.
 */
export const paintIndexedFrame = (frame: IndexedFrame): Frame => {
  // Look up by panel code (blue is 5, green is 6), not by the position in the palette.
  const lookup = new Map(frame.palette.map((entry) => [entry.index, entry.measuredRgb]));
  const pixels = new Uint8Array(frame.indices.length * 3);
  for (let p = 0; p < frame.indices.length; p++) {
    const rgb = lookup.get(frame.indices[p]!);
    if (rgb === undefined) throw new RangeError(`paintIndexedFrame: the code ${frame.indices[p]} is not in the palette`);
    pixels[p * 3] = rgb[0];
    pixels[p * 3 + 1] = rgb[1];
    pixels[p * 3 + 2] = rgb[2];
  }
  return { kind: 'rgb', width: frame.width, height: frame.height, pixels };
};

/** The PNG of the preview of an `IndexedFrame` (8-bit RGB, the encoder of the file profile). */
export const encodeIndexedFramePng = (frame: IndexedFrame): Uint8Array => encodeFramePng(paintIndexedFrame(frame));
