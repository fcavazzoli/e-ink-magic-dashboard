import { beforeAll, describe, expect, it } from 'vitest';
import { StaleBadge, defineWidget, z, type AnyWidget } from '@magicdashboard/sdk/widget';
import type { ExpandedNode } from '@magicdashboard/renderer';
import { createWidgetKit, ctxAt, staleSlot, type WidgetKit } from './widget.js';

// The kit gives the texts and the tree that the renderer draws, also for a widget in the JSX
// form of ADR-0011: a function component (`<StaleBadge />`) and a fragment.

const fragment = Symbol.for('react.fragment');

/** A widget without slots whose tree has a function component inside a fragment. */
const jsxFormWidget = defineWidget({
  id: 'jsx-form',
  version: 1,
  name: { es: 'jsx-form', en: 'jsx-form' },
  data: {},
  config: z.object({}),
  size: { min: { w: 160, h: 90 }, default: { w: 160, h: 90 }, max: { w: 160, h: 90 } },
  freshness: { maxAgeMs: 60_000 },
  render: ({ size, theme, ctx }) => ({
    type: 'div',
    props: {
      style: { display: 'flex', flexDirection: 'column', width: size.w, height: size.h, backgroundColor: theme.colors.bg },
      children: {
        type: fragment,
        props: {
          children: [
            { type: 'span', props: { style: { color: theme.colors.fg }, children: 'Title' }, key: null },
            { type: StaleBadge, props: { state: staleSlot({}, '2026-12-04T09:30:00Z'), theme, ctx }, key: null },
          ],
        },
        key: null,
      },
    },
    key: null,
  }),
}) as unknown as AnyWidget;

const typesOf = (nodes: readonly ExpandedNode[], out: unknown[] = []): unknown[] => {
  for (const node of nodes) {
    if (typeof node === 'string') continue;
    out.push(node.type);
    const { children } = node.props;
    if (children !== undefined) typesOf(Array.isArray(children) ? children : [children as ExpandedNode], out);
  }
  return out;
};

let kit: WidgetKit;
beforeAll(async () => {
  kit = await createWidgetKit();
});

describe('widget kit with a function component and a fragment', () => {
  it('gives the texts that the function component draws', async () => {
    const result = await kit.render(jsxFormWidget, { data: {}, size: { w: 160, h: 90 }, ctx: ctxAt({ locale: 'en-US' }) });
    expect(result.texts).toContain('Title');
    expect(result.texts.join(' ')).toMatch(/Stale · 09:30/);
  });

  it('gives a tree with only tag names, as the renderer draws it', async () => {
    const result = await kit.render(jsxFormWidget, { data: {}, size: { w: 160, h: 90 } });
    const types = typesOf(result.tree);
    expect(types.length).toBeGreaterThan(2);
    expect(types.every((type) => typeof type === 'string')).toBe(true);
  });
});
