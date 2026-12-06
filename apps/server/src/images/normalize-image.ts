import { encode } from 'fast-png';
import type { SyncRasterize } from '@magicdashboard/renderer';
import { mediaTypes, sniffImage } from './image-format.js';

// Card 1.20: each downloaded image is decoded and made smaller with the rasterize port of the
// renderer (an SVG with one `<image>` at the target size), then encoded again as an RGBA PNG
// with `fast-png`. No other native dependency (AGENTS.md rule 11) [PROPOSED, ADR-0018].

export type Size = { readonly width: number; readonly height: number };

/** The largest `size.max` of the widgets: the full panel [PROPOSED, ADR-0018]. */
export const IMAGE_MAX_SIZE: Size = { width: 800, height: 480 };

/**
 * The largest source image (in pixels) that the cache decodes: 2048 × 2048 (16 MB of RGBA). A
 * small file can declare a very large image; resvg decodes all of it in memory, and the Pi 2 has
 * 1 GB. The decode is synchronous on the event loop of the server, so a smaller limit also keeps
 * the block short. The time on the Pi 2 is not measured yet [PROPOSED, ADR-0018].
 */
export const IMAGE_MAX_SOURCE_PIXELS = 2048 * 2048;

export type NormalizedImage = { png: Uint8Array; width: number; height: number };

export type ImageRejection =
  /** Not a PNG, a JPEG or a GIF (for example an SVG, a WebP or an HTML page). */
  | 'format'
  /** The source image has more than `IMAGE_MAX_SOURCE_PIXELS`. */
  | 'too_large'
  /** The rasterizer threw, or gave no visible pixel (resvg gives a transparent image for bytes that it cannot decode). */
  | 'decode';

export type NormalizeResult = ({ ok: true } & NormalizedImage) | { ok: false; reason: ImageRejection };

/** The size inside `max` with the same aspect ratio. An image that fits stays at its size (never larger). */
export const fitInside = (source: Size, max: Size): Size => {
  const scale = Math.min(1, max.width / source.width, max.height / source.height);
  return {
    width: Math.max(1, Math.min(max.width, Math.round(source.width * scale))),
    height: Math.max(1, Math.min(max.height, Math.round(source.height * scale))),
  };
};

const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');

export type NormalizeOptions = { rasterize: SyncRasterize; maxSize?: Size };

/** Decodes `bytes`, makes the image fit inside `maxSize` and encodes it as an RGBA PNG. */
export const normalizeImage = (bytes: Uint8Array, { rasterize, maxSize = IMAGE_MAX_SIZE }: NormalizeOptions): NormalizeResult => {
  const info = sniffImage(bytes);
  if (info === undefined) return { ok: false, reason: 'format' };
  if (info.width * info.height > IMAGE_MAX_SOURCE_PIXELS) return { ok: false, reason: 'too_large' };
  const { width, height } = fitInside(info, maxSize);
  // The media type comes from the bytes: resvg does not decode data with a different media type.
  const href = `data:${mediaTypes[info.format]};base64,${toBase64(bytes)}`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<image x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="none" href="${href}"/></svg>`;
  let rgba: Uint8Array;
  try {
    rgba = rasterize(svg, width, height);
  } catch {
    return { ok: false, reason: 'decode' };
  }
  let visible = false;
  for (let i = 3; i < rgba.length && !visible; i += 4) visible = rgba[i] !== 0;
  if (!visible) return { ok: false, reason: 'decode' };
  return { ok: true, png: encode({ width, height, data: rgba, channels: 4, depth: 8 }), width, height };
};
