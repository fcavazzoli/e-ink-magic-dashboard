/**
 * The rasterize port [PROPOSED, ADR-0003]: an SVG of `w × h` pixels to RGBA bytes
 * (`w × h × 4`, rows from the top, straight alpha: the color is not multiplied by the alpha).
 * The composition root injects the implementation (`@magicdashboard/renderer/resvg` by
 * default); the benchmark (card 1.40) can replace it with no change to the renderer.
 */
export type Rasterize = (svg: string, w: number, h: number) => Uint8Array;
