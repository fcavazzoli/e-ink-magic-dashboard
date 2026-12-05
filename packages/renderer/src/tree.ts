// The JSX tree of a widget as plain data. A JSX runtime and the SDK both make
// `{ type, props, key }` objects; Satori accepts them.

/** An element after `expand`: its `type` is a tag name and its children are expanded. */
export type HostElement = {
  readonly type: string;
  readonly props: Readonly<Record<string, unknown>> & { readonly children?: ExpandedNode | readonly ExpandedNode[] };
  readonly key: unknown;
};

/** A node after `expand`: an element or a text. */
export type ExpandedNode = HostElement | string;

const fragment = Symbol.for('react.fragment');

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * Makes the tree that the renderer checks and gives to Satori: a function component is called
 * with its props, a fragment is replaced by its children, `null`, `undefined` and booleans are
 * removed, and a number becomes a text. A node that is not one of these is a `TypeError`.
 */
export const expand = (node: unknown): ExpandedNode[] => {
  if (node === null || node === undefined || typeof node === 'boolean') return [];
  if (typeof node === 'string') return [node];
  if (typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(expand);
  if (!isRecord(node) || !('type' in node)) throw new TypeError(`Not a JSX node: ${describe(node)}`);
  const { type, key } = node;
  const props = isRecord(node['props']) ? node['props'] : {};
  if (typeof type === 'function') return expand((type as (props: unknown) => unknown)(props));
  if (type === fragment) return expand(props['children']);
  if (typeof type !== 'string') throw new TypeError(`Not a JSX element type: ${describe(type)}`);
  const children = expand(props['children']);
  const rest = { ...props };
  delete rest['children'];
  return [{ type, props: children.length === 0 ? rest : { ...rest, children }, key: key ?? null }];
};

/** A short description of a value for an error message (never its full content). */
export const describe = (value: unknown): string => {
  if (typeof value === 'string') return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
  if (typeof value === 'symbol') return value.toString();
  if (typeof value === 'function') return 'a function';
  if (Array.isArray(value)) return 'a list';
  return value === null ? 'null' : typeof value;
};

/** Calls `visit` for each element of an expanded tree, parents first. */
export const walkElements = (nodes: readonly ExpandedNode[], visit: (element: HostElement) => void): void => {
  for (const node of nodes) {
    if (typeof node === 'string') continue;
    visit(node);
    const { children } = node.props;
    if (children !== undefined) walkElements(Array.isArray(children) ? children : [children as ExpandedNode], visit);
  }
};

/** Calls `visit` for each text of an expanded tree, in order. */
export const walkTexts = (nodes: readonly ExpandedNode[], visit: (text: string) => void): void => {
  for (const node of nodes) {
    if (typeof node === 'string') visit(node);
    else {
      const { children } = node.props;
      if (children !== undefined) walkTexts(Array.isArray(children) ? children : [children as ExpandedNode], visit);
    }
  }
};
