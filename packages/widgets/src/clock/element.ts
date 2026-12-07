// Elements without a JSX runtime: the same `{ type, props, key }` objects that the SDK tiles
// use and that Satori accepts [PROPOSED, ADR-0018]. `null` children are left out.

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

export type Child = BoxElement | ImageElement | string;

/** A `div` or a `span` with a style and its children. One child stays a single child. */
export const el = (type: BoxElement['type'], style: Style, ...children: (Child | null)[]): BoxElement => {
  const kept = children.filter((child): child is Child => child !== null);
  return {
    type,
    props: kept.length === 0 ? { style } : { style, children: kept.length === 1 ? (kept[0] as Child) : kept },
    key: null,
  };
};
