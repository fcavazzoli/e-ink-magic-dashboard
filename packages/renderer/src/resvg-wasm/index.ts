import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Resvg, initWasm } from '@resvg/resvg-wasm';
import { checkSize, unpremultiply, type SyncRasterize } from '../rasterize.js';
import { fontPaths } from '../fonts.js';

// @magicdashboard/renderer/resvg-wasm: the rasterize port with `@resvg/resvg-wasm` (the same
// engine as the default, compiled to WebAssembly: no native binary) [PROPOSED, ADR-0003,
// card 1.40]. A separate entry, so the other entries never load the WebAssembly module. Only the
// benchmark (card 1.40) or a composition root that selects it imports this entry.

const require = createRequire(import.meta.url);

// `initWasm` can run only one time in a process: each call of the factory waits for the same
// initialization. A failed initialization is not kept: the next call tries again (`initWasm` marks
// the module as initialized only after a success).
let initialized: Promise<void> | undefined;

/**
 * Loads the `.wasm` file of the package from the disk (no network) and the font files of
 * `packages/fonts`, and gives a synchronous rasterizer. The same rules as `resvgRasterize`: no
 * system fonts, straight alpha, an output of a different size is an error. The WebAssembly memory
 * of each render is released (`free`) before the function returns.
 */
export const createResvgWasmRasterize = async (): Promise<SyncRasterize> => {
  initialized ??= readFile(require.resolve('@resvg/resvg-wasm/index_bg.wasm'))
    .then((bytes) => initWasm(bytes))
    .catch((error: unknown) => {
      initialized = undefined;
      throw error;
    });
  await initialized;
  const fontBuffers = await Promise.all(fontPaths().map(async (path) => new Uint8Array(await readFile(path))));
  return (svg, w, h) => {
    const resvg = new Resvg(svg, { fitTo: { mode: 'original' }, font: { fontBuffers, defaultFontFamily: 'Inter' } });
    try {
      const image = resvg.render();
      try {
        checkSize(image.width, image.height, w, h);
        return unpremultiply(new Uint8Array(image.pixels));
      } finally {
        image.free();
      }
    } finally {
      resvg.free();
    }
  };
};
