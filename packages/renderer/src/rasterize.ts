/**
 * The rasterize port [PROPOSED, ADR-0003]: an SVG of `w × h` pixels to RGBA bytes
 * (`w × h × 4`, rows from the top, straight alpha: the color is not multiplied by the alpha).
 * The composition root injects the implementation (`@magicdashboard/renderer/resvg` by
 * default). The renderer awaits the result, so an implementation can be asynchronous
 * (`sharp` has only an asynchronous API) [PROPOSED, ADR-0018, card 1.40].
 */
export type Rasterize = (svg: string, w: number, h: number) => Uint8Array | Promise<Uint8Array>;

/**
 * A synchronous implementation of the port. The image normalization of the server (card 1.20)
 * needs it; `resvgRasterize` is one [PROPOSED, ADR-0018, card 1.40].
 */
export type SyncRasterize = (svg: string, w: number, h: number) => Uint8Array;

/**
 * Converts premultiplied RGBA bytes to straight alpha, in place. resvg (native and WebAssembly)
 * gives premultiplied alpha.
 */
export const unpremultiply = (rgba: Uint8Array): Uint8Array => {
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = rgba[i + 3] as number;
    if (alpha === 0 || alpha === 255) continue;
    for (let c = i; c < i + 3; c++) rgba[c] = Math.min(255, Math.round(((rgba[c] as number) * 255) / alpha));
  }
  return rgba;
};

/** The size check of each implementation: an output of a different size is an error. */
export const checkSize = (width: number, height: number, w: number, h: number): void => {
  if (width !== w || height !== h) throw new RangeError(`rasterize: expected ${w}×${h} pixels, got ${width}×${height}`);
};
