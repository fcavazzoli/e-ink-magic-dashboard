import { describe, expect, it } from 'vitest';

import { fileTheme, spectra6Theme } from '../packages/display/src/index.ts';
import { fonts } from '../packages/fonts/src/index.ts';

// Card 1.7: the theme of a profile names fonts that exist in packages/fonts, so the renderer
// and the editor find them. `display` cannot import `fonts` (architecture §4), so this
// repository test checks the two packages together.

describe.each([
  ['file', fileTheme],
  ['HAT (E)', spectra6Theme],
])('the %s theme', (_name, theme) => {
  it.each(['body', 'display'] as const)('names an existing font for the role %s', (role) => {
    expect(fonts.map((font) => font.id)).toContain(theme.fonts[role]);
  });
});
