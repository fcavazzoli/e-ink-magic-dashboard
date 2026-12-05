import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fonts as fontFiles } from '@magicdashboard/fonts';

// The fonts of `packages/fonts` in memory (ADR-0016). No system fonts.

/** One font file in memory. `id` is the `FontId` of the theme; `family` is the CSS family. */
export type RendererFont = {
  readonly id: string;
  readonly family: string;
  readonly weight: 400 | 700;
  readonly style: 'normal';
  readonly data: Buffer;
};

const require = createRequire(import.meta.url);

let paths: readonly string[] | undefined;

/** The absolute paths of the font files of `packages/fonts`, in the order of its metadata. */
export const fontPaths = (): readonly string[] =>
  (paths ??= fontFiles.map((font) => require.resolve(`@magicdashboard/fonts/${font.path}`)));

/**
 * Reads the font files of `packages/fonts`. Call it one time and give the same list to each
 * render: Satori keeps the parsed fonts for the identity of the list (ADR-0003).
 */
export const loadFonts = async (): Promise<readonly RendererFont[]> =>
  Promise.all(
    fontFiles.map(async (font, index) => ({
      id: font.id,
      family: font.family,
      weight: font.weight,
      style: font.style,
      data: await readFile(fontPaths()[index] as string),
    })),
  );
