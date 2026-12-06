import type { PaletteEntry, Rgb } from '@magicdashboard/types';

// The nominal Spectra 6 palette of the HAT (E) (ADR-0009, ADR-0012). `index` is the panel
// code of the official driver (`epd7in3e.py`, `getbuffer`): 0 black, 1 white, 2 yellow,
// 3 red, 5 blue, 6 green. Code 4 is not used (in the driver palette it is a second black).
// `nominalRgb` is the RGB of the driver palette. `measuredRgb` is equal to `nominalRgb` until
// card 0.5 measures the real colors of the panel (ADR-0012, Consequences).

const entry = (index: number, rgb: Rgb): PaletteEntry => Object.freeze({ index, nominalRgb: rgb, measuredRgb: rgb });

/** The 6 colors of the HAT (E), with the panel codes of the official driver. */
export const SPECTRA6: readonly PaletteEntry[] = Object.freeze([
  entry(0, Object.freeze([0, 0, 0] as const)), // black
  entry(1, Object.freeze([255, 255, 255] as const)), // white
  entry(2, Object.freeze([255, 255, 0] as const)), // yellow
  entry(3, Object.freeze([255, 0, 0] as const)), // red
  entry(5, Object.freeze([0, 0, 255] as const)), // blue
  entry(6, Object.freeze([0, 255, 0] as const)), // green
]);
