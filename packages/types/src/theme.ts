import type { FontId } from './ids.js';

// Theme: semantic tokens; each DisplayProfile maps them to its colors
export const themeTokens = ['fg', 'bg', 'muted', 'positive', 'negative', 'accent', 'warning'] as const;
export type ThemeToken = (typeof themeTokens)[number];
export type Theme = {
  colors: Record<ThemeToken, `#${string}`>;
  fonts: { body: FontId; display: FontId };
};
