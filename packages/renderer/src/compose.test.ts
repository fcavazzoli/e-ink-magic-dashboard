import { describe, expect, it } from 'vitest';
import type { Tile, WidgetInstanceId } from '@magicdashboard/types';
import { composeFrame } from './compose.js';
import { pixel } from './test-support.js';

const solid = (id: string, rect: { x: number; y: number; w: number; h: number }, zIndex: number, rgba: [number, number, number, number]): Tile => ({
  ...rect,
  zIndex,
  instanceId: id as WidgetInstanceId,
  rgba: new Uint8Array(rect.w * rect.h * 4).map((_, i) => rgba[i % 4] as number),
});

describe('composeFrame', () => {
  it('blends a tile with alpha over the background', () => {
    const frame = composeFrame([solid('a', { x: 0, y: 0, w: 2, h: 2 }, 0, [0, 0, 0, 128])], [255, 255, 255]);
    expect(pixel(frame, 0, 0)).toEqual([127, 127, 127]);
    expect(pixel(frame, 2, 2)).toEqual([255, 255, 255]);
  });

  it('cuts a tile at the edges of the canvas, also at a negative position', () => {
    const frame = composeFrame([solid('a', { x: -1, y: -1, w: 2, h: 2 }, 0, [1, 2, 3, 255]), solid('b', { x: 799, y: 479, w: 5, h: 5 }, 0, [4, 5, 6, 255])], [0, 0, 0]);
    expect(pixel(frame, 0, 0)).toEqual([1, 2, 3]);
    expect(pixel(frame, 1, 1)).toEqual([0, 0, 0]);
    expect(pixel(frame, 799, 479)).toEqual([4, 5, 6]);
  });

  it('draws by zIndex, then by instanceId in code-unit order (not by locale)', () => {
    const rect = { x: 0, y: 0, w: 1, h: 1 };
    // 'B' < 'a' in code units; a locale order would put 'a' first.
    const frame = composeFrame([solid('a', rect, 0, [1, 1, 1, 255]), solid('B', rect, 0, [2, 2, 2, 255])], [0, 0, 0]);
    expect(pixel(frame, 0, 0)).toEqual([1, 1, 1]);
    const byZ = composeFrame([solid('z', rect, 5, [3, 3, 3, 255]), solid('a', rect, 9, [4, 4, 4, 255])], [0, 0, 0]);
    expect(pixel(byZ, 0, 0)).toEqual([4, 4, 4]);
  });
});
