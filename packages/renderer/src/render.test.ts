import { beforeAll, describe, expect, it } from 'vitest';
import { defineWidget, slot, z, type AnyWidget, type Assets } from '@magicdashboard/sdk/widget';
import type { WidgetInstanceId } from '@magicdashboard/types';
import { encodePng } from './png.js';
import { loadFonts, type RendererFont } from './fonts.js';
import { renderDashboard, renderTile, type DashboardSlots, type RenderOptions } from './render.js';
import { resvgRasterize } from './resvg/index.js';
import {
  block,
  count,
  dashboard,
  instance,
  noAssets,
  pixel,
  registryOf,
  rgb,
  sameOutside,
  synced,
  textCapability,
  theme,
  unsynced,
  widget,
} from './test-support.js';

let fonts: readonly RendererFont[];
beforeAll(async () => {
  fonts = await loadFonts();
});

const options = (registry: RenderOptions['registry'], extra: Partial<RenderOptions> = {}): RenderOptions => ({
  registry,
  theme,
  fonts,
  assetsFor: () => noAssets,
  ctx: synced,
  rasterize: resvgRasterize,
  ...extra,
});

const noSlots: DashboardSlots = new Map();

const label = widget('label', ({ size }) => ({
  type: 'div',
  props: { style: { display: 'flex', width: size.w, height: size.h, fontSize: 24 }, children: 'Bitcoin ₿ 97.000' },
  key: null,
}));
const thrower = widget('thrower', () => {
  throw new Error('token=secret');
});

describe('renderDashboard', () => {
  it('gives the same bytes for the same input, two times in the same process', async () => {
    const board = dashboard([instance('label', { x: 10, y: 10, w: 300, h: 60 }), instance('block', { x: 400, y: 200, w: 50, h: 50 })]);
    const opts = options(registryOf(label, block('block', 'accent')));
    const first = await renderDashboard(board, noSlots, opts);
    const second = await renderDashboard(board, noSlots, opts);
    expect(first.width).toBe(800);
    expect(first.height).toBe(480);
    expect(Buffer.from(second.pixels).equals(Buffer.from(first.pixels))).toBe(true);
    expect(Buffer.from(encodePng(second)).equals(Buffer.from(encodePng(first)))).toBe(true);
    // The text is drawn: the tile is not empty.
    expect(count(first, { x: 10, y: 10, w: 300, h: 60 }, rgb(theme.colors.fg))).toBeGreaterThan(0);
  });

  it('fills the canvas with the background token of the dashboard', async () => {
    const frame = await renderDashboard(dashboard([], 'accent'), noSlots, options(registryOf()));
    expect(count(frame, { x: 0, y: 0, w: 800, h: 480 }, rgb(theme.colors.accent))).toBe(800 * 480);
  });

  it('draws the error tile for a widget that throws, and the rest of the frame does not change', async () => {
    const box = { x: 200, y: 100, w: 200, h: 80 };
    const registry = registryOf(label, block('broken', 'accent'), thrower);
    const others = [instance('label', { x: 10, y: 10, w: 300, h: 60 }, { instanceId: 'a' as WidgetInstanceId })];
    const healthy = await renderDashboard(dashboard([...others, instance('broken', box, { instanceId: 'b' as WidgetInstanceId })]), noSlots, options(registry));
    const failed = await renderDashboard(dashboard([...others, instance('thrower', box, { instanceId: 'b' as WidgetInstanceId })]), noSlots, options(registry));
    expect(sameOutside(healthy, failed, box)).toBe(true);
    // The error text ("Error") is in the `negative` color of the theme.
    expect(count(failed, box, rgb(theme.colors.negative))).toBeGreaterThan(0);
  });

  it('shows the background in the box when the error tile also fails, and draws the rest of the frame', async () => {
    const box = { x: 200, y: 100, w: 200, h: 80 };
    const registry = registryOf(label, thrower);
    const others = [instance('label', { x: 10, y: 10, w: 300, h: 60 }, { instanceId: 'a' as WidgetInstanceId })];
    // The rasterizer fails for the size of the broken box, so its error tile fails too.
    const rasterize: RenderOptions['rasterize'] = (svg, w, h) => {
      if (w === box.w && h === box.h) throw new Error('rasterizer failure');
      return resvgRasterize(svg, w, h);
    };
    const errors: [string, unknown][] = [];
    const onTileError = (id: WidgetInstanceId, error: unknown) => errors.push([id, error]);
    const healthy = await renderDashboard(dashboard(others), noSlots, options(registry));
    const failed = await renderDashboard(
      dashboard([...others, instance('thrower', box, { instanceId: 'b' as WidgetInstanceId })]),
      noSlots,
      options(registry, { rasterize, onTileError }),
    );
    expect(Buffer.from(failed.pixels).equals(Buffer.from(healthy.pixels))).toBe(true);
    expect(count(failed, box, rgb(theme.colors.bg))).toBe(box.w * box.h);
    // The composition root receives the first error, with the instance that failed.
    expect(errors.map(([id, error]) => [id, (error as Error).message])).toEqual([['b', 'token=secret']]);
  });

  it('never draws a tile larger than the canvas, and does not draw a box that is not on the panel', async () => {
    const calls: [number, number][] = [];
    const rasterize: RenderOptions['rasterize'] = (svg, w, h) => {
      calls.push([w, h]);
      return resvgRasterize(svg, w, h);
    };
    const registry = registryOf(block('block', 'accent'));
    const huge = instance('block', { x: 0, y: 0, w: 100_000, h: 100_000 }, { instanceId: 'a' as WidgetInstanceId });
    const outside = instance('block', { x: 5000, y: 0, w: 100, h: 100 }, { instanceId: 'b' as WidgetInstanceId });
    const frame = await renderDashboard(dashboard([huge, outside]), noSlots, options(registry, { rasterize }));
    // Neither box is fully inside the frame (ADR-0026): no tile, no memory for its pixels.
    expect(calls).toEqual([]);
    expect(count(frame, { x: 0, y: 0, w: 800, h: 480 }, rgb(theme.colors.bg))).toBe(800 * 480);
  });

  it('draws the "not available" tile for a widgetType that is not in the registry', async () => {
    const box = { x: 0, y: 0, w: 200, h: 80 };
    const frame = await renderDashboard(dashboard([instance('removed-widget', box)]), noSlots, options(registryOf()));
    expect(count(frame, box, rgb(theme.colors.muted))).toBeGreaterThan(0);
    expect(count(frame, box, rgb(theme.colors.negative))).toBe(0);
  });

  it('draws the "not available" tile, not the widget, for a widgetVersion newer than the registry', async () => {
    const box = { x: 0, y: 0, w: 200, h: 80 };
    const registry = registryOf(block('versioned', 'accent'));
    const frame = await renderDashboard(dashboard([instance('versioned', box, { widgetVersion: 2 })]), noSlots, options(registry));
    expect(count(frame, box, rgb(theme.colors.accent))).toBe(0);
    expect(count(frame, box, rgb(theme.colors.muted))).toBeGreaterThan(0);
  });

  it('composes two widgets that overlap by zIndex, not by their order in the dashboard', async () => {
    const registry = registryOf(block('low', 'accent'), block('high', 'positive'));
    const high = instance('high', { x: 50, y: 50, w: 100, h: 100, zIndex: 2 });
    const low = instance('low', { x: 0, y: 0, w: 100, h: 100, zIndex: 1 });
    for (const widgets of [
      [high, low],
      [low, high],
    ]) {
      const frame = await renderDashboard(dashboard(widgets), noSlots, options(registry));
      expect(pixel(frame, 75, 75)).toEqual(rgb(theme.colors.positive));
      expect(pixel(frame, 25, 25)).toEqual(rgb(theme.colors.accent));
    }
  });

  it('breaks a zIndex tie by instanceId: the larger instanceId is on top', async () => {
    const registry = registryOf(block('first', 'accent'), block('second', 'positive'));
    const a = instance('first', { x: 0, y: 0, w: 100, h: 100 }, { instanceId: 'b' as WidgetInstanceId });
    const b = instance('second', { x: 50, y: 50, w: 100, h: 100 }, { instanceId: 'a' as WidgetInstanceId });
    const frame = await renderDashboard(dashboard([b, a]), noSlots, options(registry));
    expect(pixel(frame, 75, 75)).toEqual(rgb(theme.colors.accent));
  });

  it('gives each widget its resolved slots and its parsed config', async () => {
    const colored = defineWidget({
      id: 'colored',
      version: 1,
      name: { es: 'Color', en: 'Color' },
      data: { value: slot(textCapability) },
      config: z.object({ token: z.enum(['accent', 'positive']).default('positive') }),
      size: { min: { w: 1, h: 1 }, default: { w: 1, h: 1 }, max: { w: 800, h: 480 } },
      freshness: { maxAgeMs: 60_000 },
      render: ({ data, config, size, theme: t }) => ({
        type: 'div',
        props: { style: { display: 'flex', width: size.w, height: size.h, backgroundColor: (data.value.value as { text: string }).text === 'use-config' ? t.colors[config.token] : t.colors.fg } },
        key: null,
      }),
    }) as unknown as AnyWidget;
    const item = instance('colored', { w: 20, h: 20 });
    const slots: DashboardSlots = new Map([[item.instanceId, { value: { status: 'ok', value: { text: 'use-config' }, observedAt: '2026-12-04T11:59:00Z' } }]]);
    const frame = await renderDashboard(dashboard([item]), slots, options(registryOf(colored)));
    expect(pixel(frame, 10, 10)).toEqual(rgb(theme.colors.positive));

    // Without resolved data, the required slot is unbound: the SDK draws its standard tile.
    const unboundFrame = await renderDashboard(dashboard([{ ...item, layout: { ...item.layout, w: 200, h: 80 } }]), noSlots, options(registryOf(colored)));
    expect(count(unboundFrame, { x: 0, y: 0, w: 200, h: 80 }, rgb(theme.colors.muted))).toBeGreaterThan(0);

    // A config that does not parse gives the error tile.
    const bad = { ...item, layout: { ...item.layout, w: 200, h: 80 }, config: { token: 'red' } };
    const badFrame = await renderDashboard(dashboard([bad]), slots, options(registryOf(colored)));
    expect(count(badFrame, { x: 0, y: 0, w: 200, h: 80 }, rgb(theme.colors.negative))).toBeGreaterThan(0);
  });

  it('draws a box that touches the edges of the frame, and not a box that is partly outside it (ADR-0026)', async () => {
    const inside = instance('block', { x: 700, y: 380, w: 100, h: 100 }, { instanceId: 'a' as WidgetInstanceId });
    const across = instance('block', { x: -50, y: 0, w: 100, h: 100 }, { instanceId: 'b' as WidgetInstanceId });
    const frame = await renderDashboard(dashboard([inside, across]), noSlots, options(registryOf(block('block', 'accent'))));
    expect(pixel(frame, 799, 479)).toEqual(rgb(theme.colors.accent));
    // The panel never shows a cut widget: the box across the left edge is not drawn.
    expect(count(frame, { x: 0, y: 0, w: 50, h: 100 }, rgb(theme.colors.bg))).toBe(50 * 100);
  });
});

describe('renderDashboard, allowlist of elements and attributes', () => {
  const box = { x: 0, y: 0, w: 200, h: 80 };
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const assets: Assets = { resolve: () => png, local: () => png };
  const tree = (node: unknown) => widget('tree', () => node);
  const frameOf = (node: unknown, extra: Partial<RenderOptions> = {}) =>
    renderDashboard(dashboard([instance('tree', box)]), noSlots, options(registryOf(tree(node)), { assetsFor: () => assets, ...extra }));
  const isErrorTile = async (node: unknown) => count(await frameOf(node), box, rgb(theme.colors.negative)) > 0;

  it.each([
    ['an element outside the list', { type: 'iframe', props: { src: png }, key: null }],
    ['an attribute outside the list', { type: 'div', props: { className: 'x' }, key: null }],
    ['an `img` whose src did not come from assets', { type: 'img', props: { src: 'https://example.com/a.png', width: 10, height: 10 }, key: null }],
    ['a `url()` in a style that did not come from assets', { type: 'div', props: { style: { backgroundImage: 'url(https://example.com/a.png)' } }, key: null }],
    ['a nested element outside the list', { type: 'div', props: { children: [{ type: 'a', props: { children: 'x' }, key: null }] }, key: null }],
  ])('gives the error tile for %s', async (_name, node) => {
    expect(await isErrorTile(node)).toBe(true);
  });

  it('draws an `img` and a `url()` whose src came from assets', async () => {
    const node = (props: { assets: Assets }) => ({
      type: 'div',
      props: {
        style: { display: 'flex', width: 200, height: 80, backgroundImage: `url(${props.assets.local('logo.png')})` },
        children: [{ type: 'img', props: { src: props.assets.resolve({ url: 'https://example.com/a.png' }), width: 10, height: 10 }, key: null }],
      },
      key: null,
    });
    const frame = await renderDashboard(dashboard([instance('img', box)]), noSlots, options(registryOf(widget('img', node)), { assetsFor: () => assets }));
    expect(count(frame, box, rgb(theme.colors.negative))).toBe(0);
  });

  it('accepts function components and fragments, and checks what they return', async () => {
    const Row = ({ text }: { text: string }) => ({ type: 'span', props: { children: text }, key: null });
    const ok = { type: 'div', props: { children: [{ type: Symbol.for('react.fragment'), props: { children: [{ type: Row, props: { text: 'a' }, key: null }] }, key: null }] }, key: null };
    expect(await isErrorTile(ok)).toBe(false);
    const Bad = () => ({ type: 'iframe', props: {}, key: null });
    expect(await isErrorTile({ type: 'div', props: { children: { type: Bad, props: {}, key: null } }, key: null })).toBe(true);
  });
});

describe('renderDashboard, inline SVG', () => {
  const box = { x: 0, y: 0, w: 100, h: 60 };
  const el = (type: string, props: Record<string, unknown>) => ({ type, props, key: null });
  const svgFrame = (children: unknown[]) =>
    renderDashboard(
      dashboard([instance('svg', box)]),
      noSlots,
      options(registryOf(widget('svg', () => el('svg', { width: 100, height: 60, viewBox: '0 0 100 60', children })))),
    );

  it('draws SVG shapes with their theme colors', async () => {
    const frame = await svgFrame([
      el('rect', { x: 0, y: 0, width: 50, height: 60, fill: theme.colors.accent }),
      el('polyline', { points: '75,0 75,60', stroke: theme.colors.positive, strokeWidth: 4, fill: 'none' }),
    ]);
    expect(pixel(frame, 25, 30)).toEqual(rgb(theme.colors.accent));
    expect(pixel(frame, 75, 30)).toEqual(rgb(theme.colors.positive));
    expect(count(frame, box, rgb(theme.colors.negative))).toBe(0);
  });

  it('draws an SVG `text` with the fonts of packages/fonts', async () => {
    const frame = await svgFrame([el('text', { x: 0, y: 40, fill: theme.colors.fg, style: { fontSize: 30 }, children: 'Hi' })]);
    expect(count(frame, box, rgb(theme.colors.fg))).toBeGreaterThan(0);
  });
});

describe('renderDashboard, SDK elements in Satori', () => {
  it('draws the unsynced indicator in the bottom-right corner, over the content of the tile', async () => {
    const box = { x: 100, y: 100, w: 300, h: 120 };
    const frame = await renderDashboard(dashboard([instance('block', box)]), noSlots, options(registryOf(block('block', 'accent')), { ctx: unsynced }));
    const warning = rgb(theme.colors.warning);
    const corner = { x: box.x + box.w - 120, y: box.y + box.h - 20, w: 120, h: 20 };
    // The indicator text is in `warning`, on a `bg` label, in the corner only.
    expect(count(frame, corner, warning)).toBeGreaterThan(0);
    expect(count(frame, corner, rgb(theme.colors.bg))).toBeGreaterThan(0);
    expect(count(frame, { ...box, h: box.h - 20 }, warning)).toBe(0);
    // The content still fills the tile.
    expect(pixel(frame, box.x + 1, box.y + 1)).toEqual(rgb(theme.colors.accent));
    expect(pixel(frame, box.x + 1, box.y + box.h - 1)).toEqual(rgb(theme.colors.accent));
    expect(pixel(frame, box.x + box.w - 1, box.y + 1)).toEqual(rgb(theme.colors.accent));
  });

  it('also draws the indicator on the tiles of the renderer', async () => {
    const box = { x: 0, y: 0, w: 300, h: 120 };
    const frame = await renderDashboard(dashboard([instance('removed-widget', box)]), noSlots, options(registryOf(), { ctx: unsynced }));
    expect(count(frame, { x: 180, y: 100, w: 120, h: 20 }, rgb(theme.colors.warning))).toBeGreaterThan(0);
  });

  it('with a synced clock draws no indicator', async () => {
    const box = { x: 0, y: 0, w: 300, h: 120 };
    const frame = await renderDashboard(dashboard([instance('block', box)]), noSlots, options(registryOf(block('block', 'accent'))));
    expect(count(frame, box, rgb(theme.colors.accent))).toBe(300 * 120);
  });
});

describe('renderTile', () => {
  it('throws for a widget that throws, so that the plugin kit finds it', async () => {
    await expect(renderTile(instance('thrower'), {}, options(registryOf(thrower)))).rejects.toThrow('token=secret');
  });

  it('gives an RGBA tile of the size of the box, with a transparent background', async () => {
    const tile = await renderTile(instance('label', { x: 5, y: 6, w: 300, h: 60, zIndex: 3 }), {}, options(registryOf(label)));
    expect(tile).toMatchObject({ x: 5, y: 6, w: 300, h: 60, zIndex: 3 });
    expect(tile.rgba.length).toBe(300 * 60 * 4);
    expect(tile.rgba[3]).toBe(0);
  });

  it('uses the rasterize port that it receives', async () => {
    const calls: [number, number][] = [];
    const rasterize = (svg: string, w: number, h: number) => {
      expect(svg.startsWith('<svg')).toBe(true);
      calls.push([w, h]);
      return new Uint8Array(w * h * 4).fill(255);
    };
    const tile = await renderTile(instance('label', { w: 30, h: 20 }), {}, options(registryOf(label), { rasterize }));
    expect(calls).toEqual([[30, 20]]);
    expect(tile.rgba.every((byte) => byte === 255)).toBe(true);
  });

  it('throws for a box larger than the canvas before it draws anything', async () => {
    let drawn = false;
    const rasterize = (_svg: string, w: number, h: number) => {
      drawn = true;
      return new Uint8Array(w * h * 4);
    };
    await expect(renderTile(instance('label', { w: 801, h: 20 }), {}, options(registryOf(label), { rasterize }))).rejects.toThrow(RangeError);
    expect(drawn).toBe(false);
  });

  it('throws when the body font of the theme is not loaded', async () => {
    await expect(renderTile(instance('label'), {}, options(registryOf(label), { fonts: [] }))).rejects.toThrow('inter-400');
  });
});
