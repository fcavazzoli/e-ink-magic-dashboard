import { decode } from 'fast-png';
import { themeTokens, type Frame, type IndexedFrame } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { SPECTRA6, encodeIndexedFramePng, hatE, paintIndexedFrame, spectra6Theme } from '../index.js';

const hex = (rgb: readonly number[]): string => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

describe('spectra6Theme', () => {
  it.each(themeTokens)('gives the token %s a nominal color of the HAT (E) palette', (token) => {
    expect(SPECTRA6.map((entry) => hex(entry.nominalRgb))).toContain(spectra6Theme.colors[token]);
  });

  it('draws text and background in different colors', () => {
    expect(spectra6Theme.colors.fg).not.toBe(spectra6Theme.colors.bg);
    expect(spectra6Theme.colors.muted).not.toBe(spectra6Theme.colors.bg);
  });
});

describe('hatE', () => {
  it('turns an 800×480 RGB frame into the 192,000 bytes of the panel', () => {
    const frame: Frame = { kind: 'rgb', width: 800, height: 480, pixels: new Uint8Array(800 * 480 * 3).fill(255) };
    const bytes = hatE.encode(hatE.toPalette(frame));
    expect(bytes.length).toBe(192_000);
    expect(bytes.every((byte) => byte === 0x11)).toBe(true); // white = code 1: "clear" of the driver
  });
});

describe('the preview of an indexed frame', () => {
  const indices = new Uint8Array(800 * 480);
  for (let p = 0; p < indices.length; p++) indices[p] = [0, 1, 2, 3, 5, 6][p % 6]!;
  const frame: IndexedFrame = { kind: 'indexed', width: 800, height: 480, indices, palette: SPECTRA6 };

  it('paints each panel code with the color of its palette entry (blue is code 5, green is code 6)', () => {
    const painted = paintIndexedFrame(frame);
    expect([...painted.pixels.subarray(0, 18)]).toEqual([0, 0, 0, 255, 255, 255, 255, 255, 0, 255, 0, 0, 0, 0, 255, 0, 255, 0]);
  });

  it('gives an 800×480 RGB PNG of the painted frame', () => {
    const png = decode(encodeIndexedFramePng(frame));
    expect([png.width, png.height, png.channels, png.depth]).toEqual([800, 480, 3, 8]);
    expect(new Uint8Array(png.data)).toEqual(paintIndexedFrame(frame).pixels);
  });

  it('refuses a code that is not in the palette (4 is not used by the panel)', () => {
    const bad: IndexedFrame = { ...frame, indices: new Uint8Array(800 * 480).fill(4) };
    expect(() => paintIndexedFrame(bad)).toThrow(RangeError);
  });
});
