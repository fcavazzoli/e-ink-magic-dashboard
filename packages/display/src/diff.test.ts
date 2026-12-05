import type { Frame, IndexedFrame } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { diffBounds } from './index.js';

const W = 800;
const H = 480;

const rgbFrame = (): Frame => ({ kind: 'rgb', width: W, height: H, pixels: new Uint8Array(W * H * 3).fill(255) });
const indexedFrame = (): IndexedFrame => ({ kind: 'indexed', width: W, height: H, indices: new Uint8Array(W * H), palette: [] });

/** Changes one channel of the pixel (x, y). */
const paint = (frame: Frame, x: number, y: number, channel = 0): Frame => {
  const pixels = frame.pixels.slice();
  pixels[(y * W + x) * 3 + channel] = 0;
  return { ...frame, pixels };
};

describe('diffBounds', () => {
  it('gives null for two equal frames', () => {
    expect(diffBounds(rgbFrame(), rgbFrame())).toBeNull();
    expect(diffBounds(indexedFrame(), indexedFrame())).toBeNull();
  });

  it.each([
    [0, 0, 0],
    [123, 45, 1],
    [799, 479, 2],
  ])('gives a 1×1 Rect at the pixel (%i, %i) when only its channel %i is different', (x, y, channel) => {
    expect(diffBounds(rgbFrame(), paint(rgbFrame(), x, y, channel))).toEqual({ x, y, w: 1, h: 1 });
  });

  it('gives the smallest box that contains each different pixel', () => {
    const next = paint(paint(rgbFrame(), 10, 300), 700, 20);
    expect(diffBounds(rgbFrame(), next)).toEqual({ x: 10, y: 20, w: 691, h: 281 });
  });

  it('compares palette indices in an indexed frame', () => {
    const next = indexedFrame();
    next.indices[479 * W + 799] = 3;
    expect(diffBounds(indexedFrame(), next)).toEqual({ x: 799, y: 479, w: 1, h: 1 });
  });
});
