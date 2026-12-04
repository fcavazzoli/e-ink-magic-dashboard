// @magicdashboard/fonts: subset OFL fonts and their metadata (ADR-0016). No runtime code and
// no imports: the server (Satori) and the editor (`@font-face`) read the same files.
//
// The font files are in `assets/` with their license (`OFL.txt`) and `licenses.json`. A
// consumer gets a file through the package export `@magicdashboard/fonts/assets/<file>`
// (for example `import.meta.resolve(...)` in Node, or a `?url` import in Vite).

/** The metadata of one font file. `id` is the value of a `FontId` (`@magicdashboard/types`). */
export type FontFile = {
  readonly id: string;
  readonly family: string;
  readonly weight: 400 | 700;
  readonly style: 'normal';
  /** Path of the file from the package root; also the subpath of the package export. */
  readonly path: string;
};

/** Inter 4.1, subset [PROPOSED, ADR-0016: one family, weights 400 and 700]. */
export const fonts = [
  { id: 'inter-400', family: 'Inter', weight: 400, style: 'normal', path: 'assets/Inter-Regular.ttf' },
  { id: 'inter-700', family: 'Inter', weight: 700, style: 'normal', path: 'assets/Inter-Bold.ttf' },
] as const satisfies readonly FontFile[];

/** The id of a font of this package. */
export type FontFileId = (typeof fonts)[number]['id'];

/**
 * The character list of the subset [PROPOSED, ADR-0016]: inclusive ranges of code points
 * and the symbols that the widgets use. To add a character, add it here and run
 * `pnpm fonts:subset` again.
 *
 * Inter 4.1 has no glyph for two code points of the ADR-0016 ranges: U+00AD (soft hyphen,
 * an invisible format character) and U+0149 (ŉ, deprecated in Unicode). They are not in the
 * list [PROPOSED, ADR-0018].
 */
export const characterList = {
  ranges: [
    [0x0020, 0x007e], // Basic Latin
    [0x00a0, 0x00ac], // Latin-1 Supplement (U+00AD is not in Inter)
    [0x00ae, 0x00ff],
    [0x0100, 0x0148], // Latin Extended-A (U+0149 is not in Inter)
    [0x014a, 0x017f],
  ],
  symbols: '₿°▲▼·…',
} as const satisfies { ranges: readonly (readonly [number, number])[]; symbols: string };
