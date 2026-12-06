import type { Rasterize } from '@magicdashboard/renderer';

// The three rasterizers of the benchmark of card 1.40 (ADR-0003). Only a child process of the
// benchmark imports one of them, so each one starts cold in its own process.

export const RASTERIZERS = ['resvg-js', 'resvg-wasm', 'sharp'] as const;
export type RasterizerName = (typeof RASTERIZERS)[number];

export const isRasterizerName = (value: string): value is RasterizerName => (RASTERIZERS as readonly string[]).includes(value);

/** The npm package of each rasterizer, for the result file. */
export const PACKAGE_OF: Readonly<Record<RasterizerName, string>> = {
  'resvg-js': '@resvg/resvg-js',
  'resvg-wasm': '@resvg/resvg-wasm',
  sharp: 'sharp',
};

export type LoadedRasterizer = {
  readonly rasterize: Rasterize;
  /** The time of the `import()` of the entry (the native module, or the JavaScript of the WebAssembly glue). */
  readonly loadMs: number;
  /** The time of the initialization after the import (the compilation of the `.wasm` file; 0 for the others). */
  readonly initMs: number;
};

/** Imports and initializes one rasterizer, and measures the two steps. */
export const loadRasterizer = async (name: RasterizerName): Promise<LoadedRasterizer> => {
  const start = performance.now();
  if (name === 'resvg-js') {
    const { resvgRasterize } = await import('@magicdashboard/renderer/resvg');
    return { rasterize: resvgRasterize, loadMs: performance.now() - start, initMs: 0 };
  }
  if (name === 'resvg-wasm') {
    const { createResvgWasmRasterize } = await import('@magicdashboard/renderer/resvg-wasm');
    const loaded = performance.now();
    const rasterize = await createResvgWasmRasterize();
    return { rasterize, loadMs: loaded - start, initMs: performance.now() - loaded };
  }
  const { sharpRasterize } = await import('@magicdashboard/renderer/sharp');
  return { rasterize: sharpRasterize, loadMs: performance.now() - start, initMs: 0 };
};
