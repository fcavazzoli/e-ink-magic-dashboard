// Elements of the SDK tiles (standard tiles, `StaleBadge`, the unsynced clock indicator).
//
// The SDK does not use JSX: `packages/sdk` depends only on `zod`, `types` and `capabilities`
// (architecture §4), and a JSX runtime is a different dependency. The SDK makes the same
// object that a JSX runtime makes, `{ type, props, key }`, which Satori accepts
// [PROPOSED, ADR-0018].

/** One CSS property of an SDK element (Satori subset). */
export type StyleValue = string | number;

/** A child of an SDK element: an element or a text. */
export type WidgetChild = WidgetElement | string;

/** An element as a JSX runtime makes it: `{ type, props, key }`. */
export type WidgetElement = {
  readonly type: 'div' | 'span';
  readonly props: { readonly style: Readonly<Record<string, StyleValue>>; readonly children?: WidgetChild | readonly WidgetChild[] };
  readonly key: null;
};

/** What `render` and `renderWidget` return: a JSX tree (Satori accepts any React-like tree). */
export type JsxElement = unknown;

/** Makes an element. One child stays a single child; more children become a list. */
export const h = (
  type: WidgetElement['type'],
  style: Record<string, StyleValue>,
  ...children: WidgetChild[]
): WidgetElement => ({
  type,
  props: children.length === 0 ? { style } : { style, children: children.length === 1 ? (children[0] as WidgetChild) : children },
  key: null,
});
