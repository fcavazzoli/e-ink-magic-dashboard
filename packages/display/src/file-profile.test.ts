import { decode } from 'fast-png';
import type { Frame } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { fileProfile } from './index.js';

const frame = (): Frame => {
  const pixels = new Uint8Array(800 * 480 * 3);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 7) % 256;
  return { kind: 'rgb', width: 800, height: 480, pixels };
};

describe('fileProfile', () => {
  it('keeps the RGB frame as it is (no quantization)', () => {
    const input = frame();
    expect(fileProfile.toPalette(input).pixels).toEqual(input.pixels);
  });

  it('encodes an 800×480 RGB PNG that decodes to the same pixels', () => {
    const input = frame();
    const png = decode(fileProfile.encode(fileProfile.toPalette(input)));
    expect([png.width, png.height, png.channels, png.depth]).toEqual([800, 480, 3, 8]);
    expect(new Uint8Array(png.data)).toEqual(input.pixels);
  });

  it('gives the same bytes for the same frame', () => {
    expect(fileProfile.encode(frame())).toEqual(fileProfile.encode(frame()));
  });
});
