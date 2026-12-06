import { fonts, type FontFileId } from '@magicdashboard/fonts';
import interBold from '@magicdashboard/fonts/assets/Inter-Bold.ttf?url';
import interRegular from '@magicdashboard/fonts/assets/Inter-Regular.ttf?url';

/**
 * The fonts of the widgets in the editor (ADR-0011, ADR-0016): the same files of
 * `packages/fonts` as the renderer of the server, never a system font. Vite copies each file to
 * `dist/assets/` (a same-origin URL, never a `data:` URL: `assetsInlineLimit: 0`), so the
 * `font-src 'self'` of the strict CSP (`default-src 'self'`) allows them [PROPOSED, ADR-0018,
 * row "Editor fonts"].
 *
 * As in the renderer, each file is registered two times: with its family (`Inter`, so that
 * `fontWeight` selects the file) and with its `FontId` (`inter-700`, so that a widget can write
 * `fontFamily: theme.fonts.display`).
 */
const urls: Record<FontFileId, string> = { 'inter-400': interRegular, 'inter-700': interBold };

/** Adds the font faces to the document and loads them. */
export async function loadWidgetFonts(): Promise<void> {
  const faces = fonts.flatMap((font) =>
    [font.family, font.id].map((family) => new FontFace(family, `url(${JSON.stringify(urls[font.id])}) format("truetype")`, { weight: String(font.weight), style: font.style })),
  );
  for (const face of faces) document.fonts.add(face);
  await Promise.all(faces.map((face) => face.load()));
}
