import type { Frame, Rgb, Tile } from '@magicdashboard/types';

const WIDTH = 800;
const HEIGHT = 480;

/** Draw order: `zIndex` from low to high, then `instanceId` in code-unit order (ADR-0003). */
const drawOrder = (a: Tile, b: Tile): number => a.zIndex - b.zIndex || (a.instanceId < b.instanceId ? -1 : a.instanceId > b.instanceId ? 1 : 0);

/**
 * Composes the RGBA tiles on the background color into an 800×480 RGB `Frame`. A tile with a
 * higher `zIndex` is drawn over a tile with a lower one; with the same `zIndex`, the tile with
 * the larger `instanceId` is drawn on top. The part of a tile outside the canvas is cut. Alpha
 * is blended with integer math, so the result is the same on each machine.
 */
export const composeFrame = (tiles: readonly Tile[], background: Rgb): Frame => {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 3);
  for (let i = 0; i < pixels.length; i += 3) pixels.set(background, i);
  for (const tile of [...tiles].sort(drawOrder)) {
    if (tile.rgba.length !== tile.w * tile.h * 4) throw new RangeError(`Tile ${tile.instanceId}: ${tile.rgba.length} bytes for ${tile.w}×${tile.h}`);
    for (let row = Math.max(0, -tile.y); row < tile.h && tile.y + row < HEIGHT; row++) {
      for (let col = Math.max(0, -tile.x); col < tile.w && tile.x + col < WIDTH; col++) {
        const src = (row * tile.w + col) * 4;
        const alpha = tile.rgba[src + 3] as number;
        if (alpha === 0) continue;
        const dst = ((tile.y + row) * WIDTH + tile.x + col) * 3;
        for (let c = 0; c < 3; c++) {
          const color = tile.rgba[src + c] as number;
          pixels[dst + c] = alpha === 255 ? color : Math.floor((color * alpha + (pixels[dst + c] as number) * (255 - alpha) + 127) / 255);
        }
      }
    }
  }
  return { kind: 'rgb', width: WIDTH, height: HEIGHT, pixels };
};
