import type { FontId, Theme } from '@magicdashboard/types';

// Theme values of the profiles (ADR-0016). Each `DisplayProfile` has its own theme
// (ADR-0012). The font ids are the ids of `@magicdashboard/fonts` (`display` does not import
// it, architecture §4); tests/themes.test.ts checks that each id exists there.

const interRegular = 'inter-400' as FontId;
const interBold = 'inter-700' as FontId;

/**
 * Theme of the file profile (PNG) [PROPOSED, ADR-0016: values for free RGB]. The LCD profile
 * uses the same values when it exists. The HAT (E) theme waits for its nominal palette
 * (ADR-0018: the HAT E parts of card 1.7 are deferred).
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
