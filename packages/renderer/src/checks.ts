import { characterList } from '@magicdashboard/fonts';
import type { Theme } from '@magicdashboard/types';
import { colorTokens, isNeutralColor, normalizeColor } from './color.js';
import { describe, expand, walkElements, walkTexts, type ExpandedNode } from './tree.js';

// The checks of the widget tree. The renderer uses the allowlist on each tile; the
// `plugin-testing` kit (card 1.35) uses all three again.

/** Elements that a widget can use [PROPOSED, ADR-0018]. */
export const allowedElements: ReadonlySet<string> = new Set(['div', 'span', 'img', 'svg', 'path', 'circle', 'rect', 'line', 'polyline', 'g', 'text']);

/** Attributes that a widget can use (`children` is the structure of the tree) [PROPOSED, ADR-0018]. */
export const allowedAttributes: ReadonlySet<string> = new Set([
  'style', 'width', 'height', 'src', 'd', 'viewBox', 'fill', 'stroke', 'strokeWidth', 'x', 'y', 'cx', 'cy', 'r', 'points', 'children',
]);

/** One part of a tree that is not in the allowlist. */
export type Disallowed =
  | { kind: 'element'; element: string }
  | { kind: 'attribute'; element: string; attribute: string }
  | { kind: 'src'; element: string; attribute: string; value: string };

// CSS function names are not case-sensitive: `URL(...)` is a `url(...)` too.
const urlPattern = /url\(\s*(['"]?)([^'")]*)\1\s*\)/gi;

/** Each `url(...)` of a value; `null` if the value has `url(` that does not parse. */
const urlsOf = (value: string): string[] | null => {
  const urls = [...value.matchAll(urlPattern)].map((match) => match[2] ?? '');
  return value.split(/url\(/i).length - 1 === urls.length ? urls : null;
};

/**
 * Finds each element and attribute that is not in the allowlist, and each image source that
 * did not come from `assets`. An image source is the `src` of an element or a `url(...)` in an
 * attribute or a style value: it must be one of `assetSrcs` (the values that `assets` returned
 * for this render) and a `data:` URI, so that Satori never downloads anything. A style value
 * that is not a string or a number is also reported.
 */
export const findDisallowed = (tree: readonly ExpandedNode[], assetSrcs: ReadonlySet<string>): Disallowed[] => {
  const found: Disallowed[] = [];
  const isAssetSrc = (value: string): boolean => assetSrcs.has(value) && value.startsWith('data:');
  const checkUrls = (element: string, attribute: string, value: string): void => {
    const urls = urlsOf(value);
    if (urls === null || urls.some((url) => !isAssetSrc(url))) found.push({ kind: 'src', element, attribute, value: describe(value) });
  };
  walkElements(tree, ({ type, props }) => {
    if (!allowedElements.has(type)) {
      found.push({ kind: 'element', element: type });
      return;
    }
    for (const [attribute, value] of Object.entries(props)) {
      if (attribute === 'children') continue;
      if (!allowedAttributes.has(attribute)) found.push({ kind: 'attribute', element: type, attribute });
      else if (attribute === 'src') {
        if (typeof value !== 'string' || !isAssetSrc(value)) found.push({ kind: 'src', element: type, attribute, value: describe(value) });
      } else if (attribute === 'style') {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) {
          found.push({ kind: 'attribute', element: type, attribute });
          continue;
        }
        for (const [property, styleValue] of Object.entries(value)) {
          if (typeof styleValue === 'string') checkUrls(type, `style.${property}`, styleValue);
          else if (typeof styleValue !== 'number') found.push({ kind: 'attribute', element: type, attribute: `style.${property}` });
        }
      } else if (typeof value === 'string') checkUrls(type, attribute, value);
    }
  });
  return found;
};

/** A character of a text that the fonts of `packages/fonts` do not have. */
export type MissingGlyph = { char: string; codePoint: number };

const inFonts = (codePoint: number): boolean =>
  characterList.ranges.some(([first, last]) => codePoint >= first && codePoint <= last) ||
  [...characterList.symbols].some((symbol) => symbol.codePointAt(0) === codePoint);

/** Line breaks and tabs: Satori lays them out as white space, not as glyphs. */
const layoutCharacters = new Set(['\n', '\r', '\t']);

/**
 * Finds each character of the texts of a widget tree that is not in the font subset
 * (`characterList` of `packages/fonts`, ADR-0016), once, in the order of the texts. Satori
 * draws such a character as an empty square.
 */
export const findMissingGlyphs = (tree: unknown): MissingGlyph[] => {
  const found = new Map<number, MissingGlyph>();
  walkTexts(expand(tree), (text) => {
    for (const char of text) {
      const codePoint = char.codePointAt(0) as number;
      if (!layoutCharacters.has(char) && !inFonts(codePoint) && !found.has(codePoint)) found.set(codePoint, { char, codePoint });
    }
  });
  return [...found.values()];
};

/** A color of a widget tree that is not a theme color. */
export type OffThemeColor = { element: string; property: string; value: string };

/** SVG elements that fill an area or a glyph (default fill: black). */
const filledShapes = new Set(['path', 'circle', 'rect', 'polyline', 'text']);

/** Style properties whose whole value is one color. */
const isColorProperty = (property: string): boolean => /color$/i.test(property) || property === 'fill' || property === 'stroke';

/** Style properties that can contain colors among other values. */
const isMixedProperty = (property: string): boolean =>
  /^(background|backgroundImage|border(Top|Right|Bottom|Left)?|outline|boxShadow|textShadow|textDecoration|WebkitTextStroke|filter)$/.test(property);

/**
 * Finds each color in the `style` props (and the `fill` and `stroke` attributes) of a widget
 * tree that is not one of the theme colors. It reads the tree, not the pixels: anti-aliasing
 * makes intermediate colors that are not errors [PROPOSED, ADR-0018]. Hex colors are compared
 * without case and in their long form; `rgb()` and named colors are compared by value;
 * `transparent`, `currentColor` and `none` are not colors. A theme color with an alpha below 1
 * is a different color and is reported. An SVG shape or `text` without a `fill` on it or on an
 * SVG ancestor (`svg`, `g`) is reported: SVG fills it with black.
 */
export const findOffThemeColors = (tree: unknown, theme: Theme): OffThemeColor[] => {
  const themeColors = new Set(Object.values(theme.colors).map((color) => normalizeColor(color)));
  const isThemeColor = (color: string): boolean => {
    const normalized = normalizeColor(color);
    return normalized !== null && themeColors.has(normalized);
  };
  const found: OffThemeColor[] = [];
  const check = (element: string, property: string, value: unknown): void => {
    if (typeof value !== 'string') return;
    if (isColorProperty(property)) {
      if (!isNeutralColor(value) && !isThemeColor(value)) found.push({ element, property, value });
    } else if (isMixedProperty(property)) {
      for (const token of colorTokens(value)) if (!isThemeColor(token)) found.push({ element, property, value: token });
    }
  };
  // SVG shapes fill with black when no `fill` is set on them or on an SVG ancestor.
  const visit = (nodes: readonly ExpandedNode[], hasFill: boolean): void => {
    for (const node of nodes) {
      if (typeof node === 'string') continue;
      const { type, props } = node;
      const style = typeof props['style'] === 'object' && props['style'] !== null ? (props['style'] as Record<string, unknown>) : {};
      check(type, 'fill', props['fill']);
      check(type, 'stroke', props['stroke']);
      for (const [property, value] of Object.entries(style)) check(type, property, value);
      const fills = hasFill || props['fill'] !== undefined || style['fill'] !== undefined;
      if (filledShapes.has(type) && !fills) found.push({ element: type, property: 'fill', value: '#000000 (SVG default)' });
      const { children } = props;
      if (children !== undefined) visit(Array.isArray(children) ? children : [children as ExpandedNode], type === 'svg' || type === 'g' ? fills : false);
    }
  };
  visit(expand(tree), false);
  return found;
};
