import { createElement, type ReactNode } from 'react';

/**
 * Converts the tree that a widget returns (`{ type, props, key }` objects, the shape of a JSX
 * runtime and of the SDK elements, ADR-0011) to React elements for the canvas. React does not
 * accept these objects as they are (they have no `$$typeof`).
 *
 * The same allowlist as the renderer of the server (`packages/renderer/src/checks.ts`): an
 * element or an attribute outside it is left out, so a widget cannot put an event handler, a
 * link or `dangerouslySetInnerHTML` in the editor. An image `src` must be one that `assets`
 * returned for this render (`allowedSrcs`); else the image is left out.
 */
const allowedElements: ReadonlySet<string> = new Set(['div', 'span', 'img', 'svg', 'path', 'circle', 'rect', 'line', 'polyline', 'g', 'text']);
const allowedAttributes: ReadonlySet<string> = new Set(['width', 'height', 'src', 'd', 'viewBox', 'fill', 'stroke', 'strokeWidth', 'x', 'y', 'cx', 'cy', 'r', 'points']);

const fragment = Symbol.for('react.fragment');

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * A style value that can load an image: `url(` and `image-set(` in any case (CSS function names
 * are not case-sensitive), and any backslash (a CSS escape can write a function name, `\75 rl(`).
 */
const loadsImage = /url\(|image-set\(|\\/i;

const styleOf = (value: unknown): Record<string, string | number> | undefined => {
  if (!isRecord(value) || Array.isArray(value)) return undefined;
  const style: Record<string, string | number> = {};
  for (const [property, item] of Object.entries(value)) {
    // Only plain values: a `url(...)` could load an image that `assets` did not give.
    if ((typeof item === 'number' && Number.isFinite(item)) || (typeof item === 'string' && !loadsImage.test(item))) style[property] = item;
  }
  return style;
};

/** The React node of a widget tree. Function components are called; `null`, `undefined` and booleans are left out. */
export function toReactNode(node: unknown, allowedSrcs: ReadonlySet<string>): ReactNode {
  const convert = (item: unknown, key: number | undefined): ReactNode => {
    if (item === null || item === undefined || typeof item === 'boolean') return null;
    if (typeof item === 'string' || typeof item === 'number') return item;
    if (Array.isArray(item)) return item.map((child, index) => convert(child, index));
    if (!isRecord(item) || !('type' in item)) return null;
    const props = isRecord(item['props']) ? item['props'] : {};
    const { type } = item;
    if (typeof type === 'function') return convert((type as (props: unknown) => unknown)(props), key);
    if (type === fragment) return convert(props['children'], key);
    if (typeof type !== 'string' || !allowedElements.has(type)) return null;
    const kept: Record<string, unknown> = key === undefined ? {} : { key };
    for (const [name, value] of Object.entries(props)) {
      if (name === 'style') {
        const style = styleOf(value);
        if (style !== undefined) kept['style'] = style;
      } else if (allowedAttributes.has(name) && (typeof value === 'string' || typeof value === 'number')) kept[name] = value;
    }
    if (type === 'img' && !(typeof kept['src'] === 'string' && allowedSrcs.has(kept['src']))) return null;
    const children = convert(props['children'], undefined);
    return children === null ? createElement(type, kept) : createElement(type, kept, children);
  };
  return convert(node, undefined);
}
