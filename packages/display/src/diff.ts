import type { Frame, IndexedFrame, Rect } from '@magicdashboard/types';

/**
 * The smallest box that contains each pixel that is different between two frames of the same
 * type; `null` when the frames are equal (ADR-0012). Today the coordinator uses it to decide
 * "nothing changed"; later it gives the window of a partial refresh (ADR-0017).
 */
export const diffBounds = <F extends Frame | IndexedFrame>(prev: F, next: F): Rect | null => {
  const bytesPerPixel = next.kind === 'rgb' ? 3 : 1;
  const a = prev.kind === 'rgb' ? prev.pixels : prev.indices;
  const b = next.kind === 'rgb' ? next.pixels : next.indices;
  if (a.length !== b.length) throw new RangeError(`diffBounds: frames of ${a.length} and ${b.length} bytes`);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < b.length; i++) {
    if (a[i] === b[i]) continue;
    const p = Math.floor(i / bytesPerPixel);
    const x = p % next.width;
    const y = Math.floor(p / next.width);
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
};
