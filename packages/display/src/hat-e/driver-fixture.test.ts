import { readFile } from 'node:fs/promises';

import { decode } from 'fast-png';
import type { Frame, IndexedFrame } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { SPECTRA6, hatE, packNibbles } from '../index.js';

// Card 3.1: `packNibbles` against the bytes of `getbuffer` of the official Waveshare driver
// (card 0.6 fixture, made on the Pi on 2026-12-06: see __fixtures__/README.md). It reads the
// fixture with Node, so `tsconfig.driver-fixture.json` (with the Node types) checks it, not the
// `tsconfig.json` of the package: there, the missing Node types prove that `.` uses no Node API.

const fixture = (name: string): Promise<Uint8Array> => readFile(new URL(`./__fixtures__/${name}`, import.meta.url)).then((data) => new Uint8Array(data));

/** The RGB frame of a PNG of the fixture (8-bit RGB or RGBA). */
const rgbFrameOf = (png: Uint8Array): Frame => {
  const image = decode(png);
  expect([image.width, image.height, image.depth]).toEqual([800, 480, 8]);
  const pixels = new Uint8Array(800 * 480 * 3);
  for (let p = 0; p < 800 * 480; p++) {
    for (let k = 0; k < 3; k++) pixels[p * 3 + k] = image.data[p * image.channels + k]!;
  }
  return { kind: 'rgb', width: 800, height: 480, pixels };
};

// pixels.png: pixel (x, y) is color[(x + y) % 6], in the order black, white, yellow, red, blue, green.
const panelCodes = [0, 1, 2, 3, 5, 6];

describe('the HAT (E) encoding against the official driver (card 0.6 fixture)', () => {
  it('packs the codes of pixels.png, built directly, to exactly the bytes of the driver', async () => {
    const driver = await fixture('pixels.bin');
    const indices = new Uint8Array(800 * 480);
    for (let y = 0; y < 480; y++) for (let x = 0; x < 800; x++) indices[y * 800 + x] = panelCodes[(x + y) % 6]!;
    const frame: IndexedFrame = { kind: 'indexed', width: 800, height: 480, indices, palette: SPECTRA6 };
    expect(driver.length).toBe(192_000);
    expect(Buffer.from(packNibbles(frame)).equals(Buffer.from(driver))).toBe(true);
  });

  it('gives exactly the bytes of the driver for pixels.png through toPalette and encode', async () => {
    const [png, driver] = await Promise.all([fixture('pixels.png'), fixture('pixels.bin')]);
    const bytes = hatE.encode(hatE.toPalette(rgbFrameOf(png)));
    expect(Buffer.from(bytes).equals(Buffer.from(driver))).toBe(true);
  });

  it('dithers the gradient of the fixture with only the 6 panel codes', async () => {
    const indexed = hatE.toPalette(rgbFrameOf(await fixture('gradient.png')));
    const used = new Set(indexed.indices);
    expect([...used].every((code) => panelCodes.includes(code))).toBe(true);
    expect(used.size).toBeGreaterThanOrEqual(4);
  });
});
