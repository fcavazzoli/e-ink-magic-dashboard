import type { IndexedFrame } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { packNibbles } from './hat-e/pack-nibbles.js';
import { hatEPartial } from './hat-e/profile.js';
import { onlyCodes, packWindow, patchWindow, planWindow } from './window.js';

// ADR-0031 [PROPOSED]: the window of a partial refresh on the HAT (E).

const caps = hatEPartial.capabilities.partial;
if (caps === false) throw new Error('the partial profile has no partial capability');
const screen = { width: 800, height: 480 };

const frameOf = (code: (x: number, y: number) => number): IndexedFrame => ({
  kind: 'indexed',
  width: 800,
  height: 480,
  indices: Uint8Array.from({ length: 800 * 480 }, (_, i) => code(i % 800, Math.floor(i / 800))),
  palette: [],
});
const at = (frame: IndexedFrame, x: number, y: number) => frame.indices[y * 800 + x];

describe('planWindow', () => {
  it('aligns x down and the right edge up to multiples of 4, and keeps the rows', () => {
    expect(planWindow({ x: 13, y: 7, w: 10, h: 3 }, caps, screen)).toEqual({ x: 12, y: 7, w: 12, h: 3 });
  });

  it('gives a full refresh for a window larger than half of the screen', () => {
    expect(planWindow({ x: 0, y: 0, w: 800, h: 241 }, caps, screen)).toBeNull();
    expect(planWindow({ x: 0, y: 0, w: 800, h: 240 }, caps, screen)).toEqual({ x: 0, y: 0, w: 800, h: 240 });
  });

  it('never goes past the right edge of the screen', () => {
    expect(planWindow({ x: 797, y: 0, w: 3, h: 1 }, caps, screen)).toEqual({ x: 796, y: 0, w: 4, h: 1 });
  });
});

describe('packWindow', () => {
  it('gives the bytes of the window in the order and format of a full frame', () => {
    const frame = frameOf((x, y) => (x + y) % 6);
    const window = { x: 4, y: 1, w: 4, h: 2 };
    const full = packNibbles(frame);
    // The same bytes as the full frame at those rows and columns (400 bytes for each row of 800 pixels).
    const expected = [...full.subarray(1 * 400 + 2, 1 * 400 + 4), ...full.subarray(2 * 400 + 2, 2 * 400 + 4)];
    expect([...packWindow(frame, window)]).toEqual(expected);
  });

  it('refuses a window outside the frame or with an odd width', () => {
    const frame = frameOf(() => 1);
    expect(() => packWindow(frame, { x: 798, y: 0, w: 4, h: 1 })).toThrow(RangeError);
    expect(() => packWindow(frame, { x: 0, y: 0, w: 3, h: 1 })).toThrow(RangeError);
  });
});

describe('patchWindow', () => {
  it('keeps the old pixels outside the window and takes the new ones inside it', () => {
    const prev = frameOf(() => 1);
    const next = frameOf(() => 0);
    const patched = patchWindow(prev, next, { x: 2, y: 1, w: 2, h: 1 });
    expect([at(patched, 1, 1), at(patched, 2, 1), at(patched, 3, 1), at(patched, 4, 1), at(patched, 2, 0), at(patched, 2, 2)]).toEqual([1, 0, 0, 1, 1, 1]);
    expect(patched.indices.reduce((zeros, code) => zeros + (code === 0 ? 1 : 0), 0)).toBe(2);
  });
});

describe('onlyCodes', () => {
  it('tells if a window has only black and white pixels', () => {
    const frame = frameOf((x) => (x === 3 ? 3 : x % 2));
    expect(onlyCodes(frame, { x: 0, y: 0, w: 3, h: 2 }, [0, 1])).toBe(true);
    expect(onlyCodes(frame, { x: 0, y: 0, w: 4, h: 2 }, [0, 1])).toBe(false);
  });
});
