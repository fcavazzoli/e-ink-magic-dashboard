import { describe, expect, it } from 'vitest';
import type { Theme } from '@magicdashboard/types';
import { frameConfig, frameStyles, tileFrame } from './index.js';

const theme = {
  colors: { fg: '#000000', bg: '#ffffff', muted: '#000000', positive: '#00ff00', negative: '#ff0000', accent: '#0000ff', warning: '#ffff00' },
  fonts: { body: 'inter-400', display: 'inter-700' },
} as unknown as Theme;
const size = { w: 320, h: 160 };

describe('tileFrame', () => {
  it('is the rule frame by default: a 2 px rule on top and the panel tile padding (ADR-0023)', () => {
    expect(frameConfig.parse(undefined)).toBe('rule');
    const frame = tileFrame({ frame: 'rule', size, theme });
    expect(frame.outer).toBeNull();
    expect(frame.rule).toMatchObject({ height: 2, marginBottom: 8, backgroundColor: '#000000' });
    expect(frame.style).toMatchObject({ width: 320, height: 160, padding: 16, backgroundColor: '#ffffff' });
    // 320 − 2 × 16 wide; 160 − 2 × 16 − (2 + 8) high.
    expect(frame.content).toEqual({ w: 288, h: 118 });
  });

  it('insets a card with a border, so two tiles side by side keep a gap, and the content stays inside the border', () => {
    const frame = tileFrame({ frame: 'outline', size, theme });
    expect(frame.outer).toMatchObject({ width: 320, height: 160, padding: 5 });
    expect(frame.style).toMatchObject({ width: 310, height: 150, border: '2px solid #000000' });
    expect(frame.rule).toBeNull();
    expect(frame.content).toEqual({ w: 310 - 2 * (11 + 2), h: 150 - 2 * (11 + 2) });
  });

  it('swaps fg and bg in an inverted card, and keeps a muted text readable when muted was fg', () => {
    const frame = tileFrame({ frame: 'inverted', size, theme });
    expect(frame.style).toMatchObject({ backgroundColor: '#000000' });
    expect(frame.theme.colors).toMatchObject({ fg: '#ffffff', bg: '#000000', muted: '#ffffff', accent: '#ffffff' });
    expect(frame.outer).toMatchObject({ backgroundColor: '#ffffff' });
  });

  it('gives each style a content size that is not negative at the smallest tile', () => {
    for (const frame of frameStyles) {
      const { content } = tileFrame({ frame, size: { w: 80, h: 40 }, theme });
      expect(content.w, frame).toBeGreaterThan(0);
      expect(content.h, frame).toBeGreaterThan(0);
    }
  });
});
