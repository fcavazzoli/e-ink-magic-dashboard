import type { FontId, Theme } from '@magicdashboard/types';

// Theme values of the profiles (ADR-0016). Each `DisplayProfile` has its own theme
// (ADR-0012). The font ids are the ids of `@magicdashboard/fonts` (`display` does not import
// it, architecture §4); tests/themes.test.ts checks that each id exists there.

const interRegular = 'inter-400' as FontId;
const interBold = 'inter-700' as FontId;

/**
 * Theme of the file profile (PNG) [PROPOSED, ADR-0016: values for free RGB]. The LCD profile
 * uses the same values when it exists.
 */
export const fileTheme: Theme = {
  colors: {
    fg: '#111111',
    bg: '#ffffff',
    muted: '#6b6b6b',
    positive: '#1a7f37',
    negative: '#cf222e',
    accent: '#0969da',
    warning: '#bf8700',
  },
  fonts: { body: interRegular, display: interBold },
};

/**
 * Theme of the HAT (E) profile [PROPOSED, ADR-0016]: each token is a color of the nominal
 * Spectra 6 palette (`SPECTRA6`), so text and backgrounds of the theme map directly to a panel
 * code with no dithering. `muted` is black: the palette has no gray, and a dithered gray makes
 * small text hard to read.
 */
export const spectra6Theme: Theme = {
  colors: {
    fg: '#000000',
    bg: '#ffffff',
    muted: '#000000',
    positive: '#00ff00',
    negative: '#ff0000',
    accent: '#0000ff',
    warning: '#ffff00',
  },
  fonts: { body: interRegular, display: interBold },
};
