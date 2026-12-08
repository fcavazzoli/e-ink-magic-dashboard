// Elements without a JSX runtime: the same `{ type, props, key }` objects that the SDK tiles
// use and that Satori accepts [PROPOSED, ADR-0018]. `null` children are left out. The `svg`
// helper makes the inline SVG elements of the renderer allowlist, for drawn shapes (a chart, a clock face): no
// image file, so the kit, `pnpm preview` and `pnpm render` draw it (docs/plugins.md, "Images and
// asset licenses").

type Style = Readonly<Record<string, string | number>>;

/** An image element. `src` must be the direct result of `assets.resolve` or `assets.local` (ADR-0011). */
export type ImageElement = {
  readonly type: 'img';
  readonly props: { readonly src: string; readonly width: number; readonly height: number; readonly style: Style };
  readonly key: null;
};

/** A `div` or a `span`. */
export type BoxElement = {
  readonly type: 'div' | 'span';
  readonly props: { readonly style: Style; readonly children?: Child | readonly Child[] };
  readonly key: null;
};

/** The SVG elements of the renderer allowlist that the widget uses. */
export type SvgType = 'svg' | 'g' | 'path' | 'circle' | 'rect' | 'polyline';

/** The attributes of the renderer allowlist that the widget uses. */
export type SvgAttributes = Readonly<{
  width?: number;
  height?: number;
  viewBox?: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  d?: string;
  cx?: number;
  cy?: number;
  r?: number;
  x?: number;
  y?: number;
  points?: string;
}>;

/** An inline SVG element. */
export type SvgElement = {
  readonly type: SvgType;
  readonly props: SvgAttributes & { readonly children?: SvgElement | readonly SvgElement[] };
  readonly key: null;
};

export type Child = BoxElement | ImageElement | SvgElement | string;

/** A `div` or a `span` with a style and its children. One child stays a single child. */
export const el = (type: BoxElement['type'], style: Style, ...children: (Child | null)[]): BoxElement => {
  const kept = children.filter((child): child is Child => child !== null);
  return {
    type,
    props: kept.length === 0 ? { style } : { style, children: kept.length === 1 ? (kept[0] as Child) : kept },
    key: null,
  };
};

/** An SVG element with its attributes and its children. One child stays a single child. */
export const svg = (type: SvgType, attributes: SvgAttributes, ...children: (SvgElement | null)[]): SvgElement => {
  const kept = children.filter((child): child is SvgElement => child !== null);
  return {
    type,
    props: kept.length === 0 ? attributes : { ...attributes, children: kept.length === 1 ? (kept[0] as SvgElement) : kept },
    key: null,
  };
};
