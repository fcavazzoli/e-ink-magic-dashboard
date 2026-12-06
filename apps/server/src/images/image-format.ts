// Card 1.20: the format and the size of a downloaded image, from its first bytes. The cache
// must know the size before it builds the SVG for the rasterize port, and it accepts only the
// raster formats that resvg decodes. It never trusts the `Content-Type` of the response, and an
// SVG (a document that can refer to other files) is never accepted [PROPOSED, ADR-0018].

/**
 * The formats that the cache accepts. WebP is not one of them: `@resvg/resvg-js` 2.6.2 (the
 * rasterizer of the renderer) gives a transparent image for WebP data [PROPOSED, ADR-0018].
 */
export type ImageFormat = 'png' | 'jpeg' | 'gif';

export type ImageInfo = { format: ImageFormat; width: number; height: number };

export const mediaTypes: Record<ImageFormat, string> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif' };

const startsWith = (bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean =>
  bytes.length >= offset + prefix.length && prefix.every((byte, i) => bytes[offset + i] === byte);

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));

const u16be = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
const u16le = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const u32be = (bytes: Uint8Array, at: number): number => u16be(bytes, at) * 0x10000 + u16be(bytes, at + 2);

const png = (bytes: Uint8Array): ImageInfo | undefined => {
  if (!startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return undefined;
  if (!startsWith(bytes, ascii('IHDR'), 12) || bytes.length < 24) return undefined;
  return { format: 'png', width: u32be(bytes, 16), height: u32be(bytes, 20) };
};

/** The size of a color table whose flag and size are in the bits of `packed` (0 if there is no table). */
const colorTableSize = (packed: number): number => ((packed & 0x80) === 0 ? 0 : 3 * 2 ** ((packed & 0x07) + 1));

/** The index after the data sub-blocks that start at `at` (each one: a size byte, then the data; size 0 ends them). */
const skipSubBlocks = (bytes: Uint8Array, at: number): number => {
  while (at < bytes.length) {
    const size = bytes[at] as number;
    at += 1 + size;
    if (size === 0) break;
  }
  return at;
};

// The decoder allocates each frame at the size of its image descriptor, not at the size of the
// logical screen. So each frame must be inside the screen: a GIF that declares a 1×1 screen and a
// 30000×30000 frame is not accepted. A GIF with no frame is not accepted either.
const gif = (bytes: Uint8Array): ImageInfo | undefined => {
  if (!startsWith(bytes, ascii('GIF87a')) && !startsWith(bytes, ascii('GIF89a'))) return undefined;
  if (bytes.length < 13) return undefined;
  const width = u16le(bytes, 6);
  const height = u16le(bytes, 8);
  let at = 13 + colorTableSize(bytes[10] as number);
  let frames = 0;
  while (at < bytes.length) {
    const block = bytes[at];
    if (block === 0x3b) break; // trailer
    if (block === 0x21) {
      // An extension: its label, then its sub-blocks.
      at = skipSubBlocks(bytes, at + 2);
    } else if (block === 0x2c) {
      if (at + 10 > bytes.length) return undefined;
      const left = u16le(bytes, at + 1);
      const top = u16le(bytes, at + 3);
      const frameWidth = u16le(bytes, at + 5);
      const frameHeight = u16le(bytes, at + 7);
      if (left + frameWidth > width || top + frameHeight > height) return undefined;
      frames += 1;
      // The local color table, the LZW minimum code size, then the image data sub-blocks.
      at = skipSubBlocks(bytes, at + 10 + colorTableSize(bytes[at + 9] as number) + 1);
    } else {
      return undefined;
    }
  }
  return frames > 0 ? { format: 'gif', width, height } : undefined;
};

// The start-of-frame markers of JPEG (baseline, progressive, lossless, arithmetic). Not C4
// (DHT), C8 (JPG) and CC (DAC).
const startOfFrame = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

const jpeg = (bytes: Uint8Array): ImageInfo | undefined => {
  if (!startsWith(bytes, [0xff, 0xd8])) return undefined;
  let at = 2;
  while (at + 3 < bytes.length) {
    if (bytes[at] !== 0xff) return undefined;
    const marker = bytes[at + 1] as number;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    // Markers without a length: TEM and RST0..RST7. SOS or EOI before a frame: no size.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return undefined;
    const length = u16be(bytes, at + 2);
    if (length < 2) return undefined;
    if (startOfFrame.has(marker)) {
      if (at + 9 > bytes.length) return undefined;
      return { format: 'jpeg', height: u16be(bytes, at + 5), width: u16be(bytes, at + 7) };
    }
    at += 2 + length;
  }
  return undefined;
};

/** The format and the size of the image, or `undefined` if it is not a PNG, a JPEG or a GIF. */
export const sniffImage = (bytes: Uint8Array): ImageInfo | undefined => {
  const info = png(bytes) ?? jpeg(bytes) ?? gif(bytes);
  return info !== undefined && info.width > 0 && info.height > 0 ? info : undefined;
};
