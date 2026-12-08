import satori, { type Font } from 'satori';

import type { Theme } from '@magicdashboard/types';
import type { RendererFont } from './fonts.js';
import type { ExpandedNode, HostElement } from './tree.js';

// The layout check of the texts of a tile [PROPOSED, ADR-0024]. The panel shows what Satori
// lays out, and Satori does not lay out as a browser (for example, a box that is not the root
// gets its padding outside its size). So the check uses Satori: each element gets a key with
// its path, and `onNodeDetected` gives the box of each element. A text must stay in the tile
// and in each box that clips it, must not be shortened with an ellipsis, and must not cover a
// different text or a drawing.

/** One text that the panel does not show in full. */
export type TextLayoutProblem = {
  readonly kind: 'outside-tile' | 'clipped' | 'squeezed' | 'ellipsis' | 'overlap';
  readonly text: string;
  readonly detail: string;
};

type Size = { readonly w: number; readonly h: number };
type Box = { left: number; top: number; width: number; height: number };
type Info = { path: string; parent: string | null; text: string | null; style: Readonly<Record<string, unknown>>; svg: boolean };

/** Lines of 1.2 or less are a little lower than the box of the font: allow 1 px up and down. */
const VERTICAL_TOLERANCE = 1;
const HORIZONTAL_TOLERANCE = 0.5;

const childrenOf = (element: HostElement): readonly ExpandedNode[] => {
  const { children } = element.props;
  if (children === undefined) return [];
  return Array.isArray(children) ? children : [children as ExpandedNode];
};

/** The tree with a key on each element (its path), and the facts of each element by path. */
const keyed = (nodes: readonly ExpandedNode[], parent: string | null, infos: Map<string, Info>, insideSvg: boolean): ExpandedNode[] =>
  nodes.map((node, index) => {
    if (typeof node === 'string') return node;
    const path = parent === null ? `${index}` : `${parent}.${index}`;
    const children = childrenOf(node);
    const texts = children.filter((child): child is string => typeof child === 'string');
    const svg = insideSvg || node.type === 'svg';
    const text = !svg && texts.length > 0 ? texts.join('').trim() : '';
    infos.set(path, { path, parent, text: text === '' ? null : text, style: (node.props['style'] as Record<string, unknown> | undefined) ?? {}, svg: node.type === 'svg' });
    const keyedChildren = keyed(children, path, infos, svg);
    return { type: node.type, props: children.length === 0 ? node.props : { ...node.props, children: keyedChildren }, key: path };
  });

const clips = (style: Readonly<Record<string, unknown>>): boolean =>
  style['overflow'] === 'hidden' || style['overflowX'] === 'hidden' || style['overflowY'] === 'hidden';

const outside = (inner: Box, outer: Box): boolean =>
  inner.left < outer.left - HORIZONTAL_TOLERANCE ||
  inner.left + inner.width > outer.left + outer.width + HORIZONTAL_TOLERANCE ||
  inner.top < outer.top - VERTICAL_TOLERANCE ||
  inner.top + inner.height > outer.top + outer.height + VERTICAL_TOLERANCE;

const overlaps = (a: Box, b: Box): boolean =>
  Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left) > 1 && Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top) > VERTICAL_TOLERANCE + 1;

const isAncestor = (ancestor: string, path: string): boolean => path.startsWith(`${ancestor}.`);

const boxText = (box: Box): string => `${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}×${Math.round(box.height)}`;

/** Lays out `tree` with Satori and gives the box of each element by its key. */
const layout = async (tree: readonly ExpandedNode[], size: Size, fonts: Font[], root: Record<string, unknown>): Promise<Map<string, Box>> => {
  const boxes = new Map<string, Box>();
  const element = { type: 'div', props: { style: { display: 'flex', width: size.w, height: size.h, ...root }, children: tree }, key: 'root' };
  await satori(element as Parameters<typeof satori>[0], {
    width: size.w,
    height: size.h,
    fonts,
    onNodeDetected: (node) => {
      if (typeof node.key === 'string') boxes.set(node.key, { left: node.left, top: node.top, width: node.width, height: node.height });
    },
  });
  return boxes;
};

/** The text styles that change the width of a text. */
const textStyleKeys = ['fontSize', 'fontFamily', 'fontWeight', 'fontStyle', 'letterSpacing', 'textTransform', 'lineHeight'] as const;

/** The default font size and line height of Satori. */
const DEFAULT_FONT_SIZE = 16;
const DEFAULT_LINE_HEIGHT = 1.2;

/**
 * Finds each text of a widget tree that the panel does not show in full. `fonts` are the fonts of
 * the renderer; `theme` gives the body font of the root, as `renderTile` does.
 */
export const findTextLayoutProblems = async (
  tree: readonly ExpandedNode[],
  size: Size,
  fonts: readonly RendererFont[],
  theme: Theme,
): Promise<TextLayoutProblem[]> => {
  const satoriFonts: Font[] = fonts.flatMap((font) => [font.family, font.id].map((name) => ({ name, data: font.data, weight: font.weight, style: font.style })));
  const body = fonts.find((font) => font.id === theme.fonts.body) ?? fonts[0];
  const root = { fontFamily: body?.family, fontWeight: body?.weight, color: theme.colors.fg };
  const infos = new Map<string, Info>();
  const boxes = await layout(keyed(tree, null, infos, false), size, satoriFonts, root);
  const tile: Box = { left: 0, top: 0, width: size.w, height: size.h };
  const problems: TextLayoutProblem[] = [];
  const texts = [...infos.values()].filter((info) => info.text !== null && boxes.has(info.path));

  // The inherited text style of an element: its own style over the styles of its parents.
  const inherited = (info: Info): Record<string, unknown> => {
    const chain: Info[] = [];
    for (let at: Info | undefined = info; at !== undefined; at = at.parent === null ? undefined : infos.get(at.parent)) chain.unshift(at);
    const style: Record<string, unknown> = { ...root };
    for (const item of chain) for (const key of textStyleKeys) if (item.style[key] !== undefined) style[key] = item.style[key];
    return style;
  };

  const ellipsisTexts: { info: Info; box: Box }[] = [];
  for (const info of texts) {
    const box = boxes.get(info.path)!;
    const text = info.text!;
    if (outside(box, tile)) {
      problems.push({ kind: 'outside-tile', text, detail: `box ${boxText(box)} in a tile of ${size.w}×${size.h}` });
      continue;
    }
    let clipped = false;
    for (let at = info.parent; at !== null && !clipped; at = infos.get(at)?.parent ?? null) {
      const ancestor = infos.get(at)!;
      const ancestorBox = boxes.get(at);
      if (ancestorBox === undefined || !clips(ancestor.style)) continue;
      // The padding of a clipping box is still inside it: Satori clips at the border box.
      if (outside(box, ancestorBox)) {
        problems.push({ kind: 'clipped', text, detail: `box ${boxText(box)} outside the box ${boxText(ancestorBox)} that clips it` });
        clipped = true;
      }
    }
    if (clipped) continue;
    // A flex box can shrink a line below the height of its font: the glyphs then go over the
    // texts around it, or out of a box that clips them, while the box itself still fits.
    const style = inherited(info);
    const fontSize = typeof style['fontSize'] === 'number' ? style['fontSize'] : DEFAULT_FONT_SIZE;
    const lineHeight = typeof style['lineHeight'] === 'number' ? style['lineHeight'] : DEFAULT_LINE_HEIGHT;
    const line = Math.min(fontSize * lineHeight, fontSize * DEFAULT_LINE_HEIGHT);
    if (box.height < line - VERTICAL_TOLERANCE - 1) {
      problems.push({ kind: 'squeezed', text, detail: `box ${boxText(box)} is lower than a line of ${Math.round(line)} px` });
      continue;
    }
    if (info.style['textOverflow'] === 'ellipsis') ellipsisTexts.push({ info, box });
  }

  // An ellipsis shortens a text that is wider than its box: lay out each such text alone, with
  // its text style and no width limit, and compare.
  if (ellipsisTexts.length > 0) {
    const probes: ExpandedNode[] = ellipsisTexts.map(({ info }, index) => ({
      type: 'div',
      props: { style: { display: 'flex', flexShrink: 0, whiteSpace: 'nowrap', ...inherited(info) }, children: [info.text!] },
      key: `probe.${index}`,
    }));
    const wide: Size = { w: 4000, h: Math.max(size.h, ellipsisTexts.length * 200) };
    const natural = await layout([{ type: 'div', props: { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }, children: probes }, key: 'probes' }], wide, satoriFonts, root);
    ellipsisTexts.forEach(({ info, box }, index) => {
      const width = natural.get(`probe.${index}`)?.width;
      if (width !== undefined && width > box.width + HORIZONTAL_TOLERANCE)
        problems.push({ kind: 'ellipsis', text: info.text!, detail: `needs ${Math.ceil(width)} px, has ${Math.floor(box.width)} px` });
    });
  }

  // A text over a different text or over a drawing. A text and its own parents are not a pair.
  const drawings = [...infos.values()].filter((info) => info.svg && boxes.has(info.path));
  const shown = texts.filter((info) => !problems.some((problem) => problem.text === info.text && problem.kind !== 'ellipsis'));
  for (const [index, a] of shown.entries()) {
    const boxA = boxes.get(a.path)!;
    for (const b of [...shown.slice(index + 1), ...drawings]) {
      if (isAncestor(a.path, b.path) || isAncestor(b.path, a.path)) continue;
      const boxB = boxes.get(b.path)!;
      if (overlaps(boxA, boxB))
        problems.push({ kind: 'overlap', text: a.text!, detail: `box ${boxText(boxA)} covers ${b.text === null ? 'a drawing' : `"${b.text}"`} at ${boxText(boxB)}` });
    }
  }
  return problems;
};
