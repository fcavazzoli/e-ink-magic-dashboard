import { Resvg } from '@resvg/resvg-js';
import { checkSize, unpremultiply, type SyncRasterize } from '../rasterize.js';
import { fontPaths } from '../fonts.js';

// @magicdashboard/renderer/resvg: the default implementation of the rasterize port. It is a
// separate entry, so the "." entry does not load the native module of resvg; the composition
// root imports it and injects it [PROPOSED, ADR-0003, ADR-0018].

/**
 * Default implementation with `@resvg/resvg-js` [PROPOSED, ADR-0003]. No system fonts: the
 * text of Satori is already paths, and an SVG `<text>` uses only the fonts of
 * `packages/fonts`. resvg gives premultiplied alpha; this function converts it to straight
 * alpha. An output of a different size is an error.
 */
export const resvgRasterize: SyncRasterize = (svg, w, h) => {
  const image = new Resvg(svg, {
    fitTo: { mode: 'original' },
    font: { loadSystemFonts: false, fontFiles: [...fontPaths()], defaultFontFamily: 'Inter' },
    logLevel: 'off',
  }).render();
  checkSize(image.width, image.height, w, h);
  return unpremultiply(new Uint8Array(image.pixels));
};
