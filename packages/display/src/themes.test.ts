import { themeTokens } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { fileTheme } from './index.js';

describe('fileTheme', () => {
  it.each(themeTokens)('gives the token %s a color in the #rrggbb form', (token) => {
    expect(fileTheme.colors[token]).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('draws text and background in different colors', () => {
    expect(fileTheme.colors.fg).not.toBe(fileTheme.colors.bg);
    expect(fileTheme.colors.muted).not.toBe(fileTheme.colors.bg);
  });
});
