import sharp from 'sharp';
import { checkSize, type Rasterize } from '../rasterize.js';

// @magicdashboard/renderer/sharp: the rasterize port with `sharp` (libvips and librsvg)
// [PROPOSED, ADR-0003, card 1.40]. A separate entry, so the other entries never load libvips.
// Only the benchmark (card 1.40) or a composition root that selects it imports this entry.

// No operation cache of libvips (default: up to 50 MB and 100 operations): the resvg rasterizers
// have none, so the memory of the three rasterizers is compared without it. Each tile is a new
// SVG, so the cache gives no hit [PROPOSED, ADR-0018, card 1.40]. It applies to the whole process.
sharp.cache(false);

/**
 * The rasterize port with `sharp`: asynchronous, because `sharp` has no synchronous API. The SVG
 * is read at 72 dpi (one SVG unit is one pixel), and the output is raw RGBA with straight alpha.
 * An output of a different size is an error.
 *
 * **Fonts:** librsvg finds the fonts of an SVG `<text>` through fontconfig, so this
 * implementation can use system fonts, which the other two never do. The text of Satori is
 * already paths, so a normal widget tile has no `<text>` [PROPOSED, ADR-0018, card 1.40].
 */
export const sharpRasterize: Rasterize = async (svg, w, h) => {
  const { data, info } = await sharp(Buffer.from(svg), { density: 72 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  checkSize(info.width, info.height, w, h);
  if (info.channels !== 4) throw new RangeError(`rasterize: expected 4 channels, got ${info.channels}`);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
};
