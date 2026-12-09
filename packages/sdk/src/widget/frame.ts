import { z } from 'zod';
import type { Theme } from '@magicdashboard/types';
import type { Size } from './define.js';
import type { StyleValue } from './element.js';

// The frame of a panel tile [PROPOSED, ADR-0024]: the border style that the user selects for each
// widget. A widget puts `frame: frameConfig` in its config schema and draws its content inside
// `tileFrame(...)`. The frame gives the outer box, the optional rule on top, the padding, the
// size of the content and the theme of the content (`inverted` swaps `fg` and `bg`). Only theme
// colors and solid lines of 2 px, so the frame is sharp on the HAT (E) (no dithering).
//
// - `rule`: a 2 px line in `fg` on top (the default, ADR-0023 "Panel tiles").
// - `outline`: a 2 px border, inset from the edges of the tile, so two tiles side by side keep a gap.
// - `rounded`: as `outline`, with round corners.
// - `inverted`: a card in `fg` with the content in `bg`, inset as `outline`.
// - `none`: no line; only the padding.

export const frameStyles = ['rule', 'outline', 'rounded', 'inverted', 'none'] as const;
export type FrameStyle = (typeof frameStyles)[number];

/** The config field of the frame. Add it as `frame: frameConfig` to the config of a widget. */
export const frameConfig = z
  .enum(frameStyles)
  .default('rule')
  .meta({ picker: 'preview', title: 'Border', description: 'A rule on top, an outline, an outline with round corners, an inverted card, or none.' });

/** The line of the frame, in px (sharp on the panel). */
const LINE = 2;

export type TileFrame = {
  /** The theme of the content: the theme of the profile, or the swapped theme of `inverted`. */
  readonly theme: Theme;
  /** The style of the card: put the children of the tile in it (a column). */
  readonly style: Readonly<Record<string, StyleValue>>;
  /**
   * The style of a box of the full tile around the card, in the `bg` of the profile, when the card
   * is inset (`outline`, `rounded`, `inverted`); `null` when the card is the full tile.
   */
  readonly outer: Readonly<Record<string, StyleValue>> | null;
  /** The style of the rule on top (the first child of the box), or `null` with no rule. */
  readonly rule: Readonly<Record<string, StyleValue>> | null;
  /** The size that is left for the content, after the inset, the border, the padding and the rule. */
  readonly content: Size;
  /** The size of the text of a label (the name on top of a tile), the same in each tile of a row. */
  readonly label: number;
  /** The scale of the tile against the default tile of 320 × 160 px. */
  readonly scale: number;
  /** The scale of the chrome: at most 1, so tiles of one row line up (ADR-0023). */
  readonly chrome: number;
};

/**
 * `inverted`: `fg` and `bg` swap. `muted` becomes the new `fg` when it is equal to the old `fg` (the
 * HAT (E) theme has no gray), and `accent` becomes the new `fg`: blue on black is not readable on the panel.
 */
const invertedTheme = (theme: Theme): Theme => ({
  ...theme,
  colors: {
    ...theme.colors,
    fg: theme.colors.bg,
    bg: theme.colors.fg,
    muted: theme.colors.muted === theme.colors.fg ? theme.colors.bg : theme.colors.muted,
    accent: theme.colors.bg,
  },
});

/** The outer box, the rule and the content theme of each frame style. */
type FrameParts = { inset: number; border: Record<string, StyleValue>; theme: Theme; rule: boolean };

const partsOf: Record<FrameStyle, (theme: Theme, chrome: number) => FrameParts> = {
  rule: (theme) => ({ inset: 0, border: {}, theme, rule: true }),
  outline: (theme, chrome) => ({ inset: insetOf(chrome), border: { border: `${LINE}px solid ${theme.colors.fg}` }, theme, rule: false }),
  rounded: (theme, chrome) => ({
    inset: insetOf(chrome),
    border: { border: `${LINE}px solid ${theme.colors.fg}`, borderRadius: Math.max(6, Math.round(14 * chrome)) },
    theme,
    rule: false,
  }),
  inverted: (theme, chrome) => ({
    inset: insetOf(chrome),
    border: { borderRadius: Math.max(6, Math.round(14 * chrome)) },
    theme: invertedTheme(theme),
    rule: false,
  }),
  none: (theme) => ({ inset: 0, border: {}, theme, rule: false }),
};

/** The space between the edge of the tile and a drawn card: two tiles side by side keep a gap of twice this. */
const insetOf = (chrome: number): number => Math.max(3, Math.round(5 * chrome));

/**
 * The frame of a tile of `size` with the style `frame` and the theme of the profile. The
 * `rule` frame gives the same boxes as the panel tiles of ADR-0023, so a tile with the default
 * config draws the same pixels as before.
 */
export const tileFrame = ({ frame, size, theme }: { frame: FrameStyle; size: Size; theme: Theme }): TileFrame => {
  const scale = Math.min(size.w / 320, size.h / 160);
  const chrome = Math.min(1, scale);
  const label = Math.max(12, Math.round(16 * chrome));
  const parts = partsOf[frame](theme, chrome);
  const border = 'border' in parts.border ? LINE : 0;
  const padding = Math.max(8, Math.round(16 * chrome)) - parts.inset;
  const ruleGap = Math.max(4, Math.round(label / 2));
  const ruleSpace = parts.rule ? LINE + ruleGap : 0;
  const box = { w: size.w - 2 * parts.inset, h: size.h - 2 * parts.inset };
  const style: Record<string, StyleValue> = {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'flex-start',
    width: box.w,
    height: box.h,
    padding,
    backgroundColor: parts.theme.colors.bg,
    overflow: 'hidden',
    ...parts.border,
    // Satori sizes a box that is not the root of its tree without its padding and its border, and
    // the renderer puts the tree of a widget in a root box of its own: without `border-box`, the
    // box is 2 × padding higher than the tile and the bottom of the content is cut.
    boxSizing: 'border-box',
  };
  return {
    theme: parts.theme,
    style,
    outer:
      parts.inset === 0
        ? null
        : { display: 'flex', width: size.w, height: size.h, padding: parts.inset, backgroundColor: theme.colors.bg, overflow: 'hidden' },
    rule: parts.rule ? { display: 'flex', flexShrink: 0, height: LINE, marginBottom: ruleGap, backgroundColor: theme.colors.fg } : null,
    content: { w: box.w - 2 * (padding + border), h: box.h - 2 * (padding + border) - ruleSpace },
    label,
    scale,
    chrome,
  };
};
