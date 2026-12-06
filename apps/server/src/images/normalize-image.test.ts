import { readFileSync } from 'node:fs';
import { decode, encode } from 'fast-png';
import { describe, expect, it } from 'vitest';
import { resvgRasterize } from '@magicdashboard/renderer/resvg';
import { sniffImage } from './image-format.js';
import { IMAGE_MAX_SIZE, fitInside, normalizeImage } from './normalize-image.js';

// Card 1.20. The fixtures are a 16×8 image, red on the left half and blue on the right half,
// as PNG, JPEG and GIF (made with `sips` of macOS from the PNG).
const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url)));

/** An RGBA PNG of `w × h`, red on the left half and blue on the right half. */
const twoColorPng = (w: number, h: number): Uint8Array => {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(x < w / 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * w + x) * 4);
  return encode({ width: w, height: h, data, channels: 4, depth: 8 });
};

const pixel = (png: Uint8Array, x: number, y: number): number[] => {
  const image = decode(png);
  const at = (y * image.width + x) * 4;
  return [...image.data.slice(at, at + 4)];
};

describe('sniffImage', () => {
  it.each([
    ['two-colors.png', 'png'],
    ['two-colors.jpg', 'jpeg'],
    ['two-colors.gif', 'gif'],
  ])('reads the format and the size of %s', (name, format) => {
    expect(sniffImage(fixture(name))).toEqual({ format, width: 16, height: 8 });
  });

  it('does not accept an SVG, a WebP or an HTML page', () => {
    const text = (value: string) => new TextEncoder().encode(value);
    expect(sniffImage(text('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'))).toBeUndefined();
    expect(sniffImage(text('<!doctype html><html></html>'))).toBeUndefined();
    expect(sniffImage(Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64'))).toBeUndefined();
  });
});

describe('fitInside', () => {
  it('keeps the aspect ratio inside 800×480 and never makes an image larger', () => {
    expect(fitInside({ width: 1600, height: 960 }, IMAGE_MAX_SIZE)).toEqual({ width: 800, height: 480 });
    expect(fitInside({ width: 2000, height: 500 }, IMAGE_MAX_SIZE)).toEqual({ width: 800, height: 200 });
    expect(fitInside({ width: 300, height: 3000 }, IMAGE_MAX_SIZE)).toEqual({ width: 48, height: 480 });
    expect(fitInside({ width: 64, height: 64 }, IMAGE_MAX_SIZE)).toEqual({ width: 64, height: 64 });
  });
});

describe('normalizeImage (the rasterize port of the renderer)', () => {
  it.each(['two-colors.png', 'two-colors.jpg', 'two-colors.gif'])('decodes %s to a PNG with the same pixels', (name) => {
    const result = normalizeImage(fixture(name), { rasterize: resvgRasterize });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([result.width, result.height]).toEqual([16, 8]);
    const [r0, , b0, a0] = pixel(result.png, 1, 4);
    const [r1, , b1, a1] = pixel(result.png, 14, 4);
    expect(r0).toBeGreaterThan(240);
    expect(b0).toBeLessThan(16);
    expect(b1).toBeGreaterThan(240);
    expect(r1).toBeLessThan(16);
    expect([a0, a1]).toEqual([255, 255]);
  });

  it('makes a large image smaller, at most to 800×480, with the same content', () => {
    const result = normalizeImage(twoColorPng(1600, 960), { rasterize: resvgRasterize });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const image = decode(result.png);
    expect([image.width, image.height]).toEqual([800, 480]);
    expect(pixel(result.png, 10, 240)).toEqual([255, 0, 0, 255]);
    expect(pixel(result.png, 790, 240)).toEqual([0, 0, 255, 255]);
  });

  it('rejects bytes that only look like an image (resvg draws nothing)', () => {
    const header = fixture('two-colors.png').slice(0, 33);
    const broken = new Uint8Array([...header, ...new TextEncoder().encode('not the rest of a PNG')]);
    expect(normalizeImage(broken, { rasterize: resvgRasterize })).toEqual({ ok: false, reason: 'decode' });
  });

  it('rejects a format that is not PNG, JPEG or GIF before the rasterizer', () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
    const rasterize = () => {
      throw new Error('the rasterizer must not run');
    };
    expect(normalizeImage(svg, { rasterize })).toEqual({ ok: false, reason: 'format' });
  });

  it('rejects an image that declares more than 2048 × 2048 pixels before it is decoded', () => {
    const header = fixture('two-colors.png').slice();
    new DataView(header.buffer).setUint32(16, 2049);
    new DataView(header.buffer).setUint32(20, 2048);
    const rasterize = () => {
      throw new Error('the rasterizer must not run');
    };
    expect(normalizeImage(header, { rasterize })).toEqual({ ok: false, reason: 'too_large' });
  });

  it('rejects a GIF whose frame is larger than its screen before it is decoded', () => {
    // A 1×1 logical screen with no color table, then one 5000×5000 frame (the decoder allocates the frame size).
    const gif = new Uint8Array([
      ...new TextEncoder().encode('GIF89a'),
      1, 0, 1, 0, 0x00, 0, 0, // logical screen 1×1, no global color table
      0x2c, 0, 0, 0, 0, 0x88, 0x13, 0x88, 0x13, 0x00, // image descriptor 5000×5000 at 0,0
      2, 2, 0x4c, 0x01, 0, // LZW minimum code size, one data sub-block, end
      0x3b,
    ]);
    const rasterize = () => {
      throw new Error('the rasterizer must not run');
    };
    expect(normalizeImage(gif, { rasterize })).toEqual({ ok: false, reason: 'format' });
    // Control: the same GIF with a 5000×5000 screen gets past the frame check, and the pixel limit stops it.
    const sameScreen = gif.slice();
    sameScreen.set([0x88, 0x13, 0x88, 0x13], 6);
    expect(normalizeImage(sameScreen, { rasterize })).toEqual({ ok: false, reason: 'too_large' });
  });
});
