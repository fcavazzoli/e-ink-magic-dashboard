import type { DisplayCapabilities, IndexedFrame, Rect } from '@magicdashboard/types';

// The window of a partial refresh (ADR-0017, ADR-0031 [PROPOSED]). Pure: the executor of the
// coordinator uses it with the last presented frame and the new one.

type PartialCapability = Exclude<DisplayCapabilities['partial'], false>;

/**
 * The window that the panel refreshes for a changed box, or `null` when a full refresh is
 * better: x goes down and the right edge goes up to the alignment of the profile, and a window
 * larger than `maxAreaRatio` of the screen gives `null` (a partial refresh is not faster, it
 * only keeps the rest of the screen still).
 */
export const planWindow = (changed: Rect, caps: PartialCapability, screen: { width: number; height: number }): Rect | null => {
  const x0 = Math.floor(changed.x / caps.alignX) * caps.alignX;
  const right = Math.min(screen.width, Math.ceil((changed.x + changed.w) / caps.alignW) * caps.alignW);
  const window = { x: x0, y: changed.y, w: right - x0, h: changed.h };
  return window.w * window.h > caps.maxAreaRatio * screen.width * screen.height ? null : window;
};

const checkInside = (frame: IndexedFrame, region: Rect, what: string) => {
  if (region.x < 0 || region.y < 0 || region.w <= 0 || region.h <= 0 || region.x + region.w > frame.width || region.y + region.h > frame.height) {
    throw new RangeError(`${what}: the region ${JSON.stringify(region)} is not inside the ${frame.width}×${frame.height} frame`);
  }
};

/**
 * The bytes of one window in the 4-bit format of `packNibbles` (ADR-0009): row by row, two
 * pixels for each byte, the left pixel in the high nibble. The width must be even.
 */
export const packWindow = (frame: IndexedFrame, region: Rect): Uint8Array => {
  checkInside(frame, region, 'packWindow');
  if (region.w % 2 !== 0) throw new RangeError(`packWindow: the width ${region.w} is not even`);
  const rowBytes = region.w >> 1;
  const bytes = new Uint8Array(rowBytes * region.h);
  for (let row = 0; row < region.h; row++) {
    const start = (region.y + row) * frame.width + region.x;
    for (let i = 0; i < rowBytes; i++) {
      const left = frame.indices[start + 2 * i]!;
      const right = frame.indices[start + 2 * i + 1]!;
      if (left > 0x0f || right > 0x0f) throw new RangeError(`packWindow: the code ${Math.max(left, right)} does not fit in 4 bits`);
      bytes[row * rowBytes + i] = (left << 4) | right;
    }
  }
  return bytes;
};

/** What the panel shows after a partial refresh: `prev` outside the window, `next` inside it. */
export const patchWindow = (prev: IndexedFrame, next: IndexedFrame, region: Rect): IndexedFrame => {
  checkInside(next, region, 'patchWindow');
  if (prev.width !== next.width || prev.height !== next.height) throw new RangeError('patchWindow: the frames have different sizes');
  const indices = Uint8Array.from(prev.indices);
  for (let row = region.y; row < region.y + region.h; row++) {
    const start = row * next.width + region.x;
    indices.set(next.indices.subarray(start, start + region.w), start);
  }
  return { ...next, indices };
};

/** `true` when each pixel of the window has one of `codes` (for example only black and white). */
export const onlyCodes = (frame: IndexedFrame, region: Rect, codes: readonly number[]): boolean => {
  checkInside(frame, region, 'onlyCodes');
  const allowed = new Set(codes);
  for (let row = region.y; row < region.y + region.h; row++) {
    const start = row * frame.width + region.x;
    for (let i = start; i < start + region.w; i++) if (!allowed.has(frame.indices[i]!)) return false;
  }
  return true;
};
