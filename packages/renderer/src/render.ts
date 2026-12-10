import satori, { type Font } from 'satori';
import {
  ErrorTile,
  NotAvailableTile,
  renderWidget,
  withUnsyncedIndicator,
  type Assets,
  type JsxElement,
  type Size,
  type WidgetRegistry,
} from '@magicdashboard/sdk/widget';
import { isOnPanel, type Ctx, type Dashboard, type Frame, type SlotState, type Theme, type Tile, type WidgetInstance, type WidgetInstanceId } from '@magicdashboard/types';
import { findDisallowed, type Disallowed } from './checks.js';
import { rgbOf } from './color.js';
import { composeFrame } from './compose.js';
import type { RendererFont } from './fonts.js';
import type { Rasterize } from './rasterize.js';
import { expand, type ExpandedNode } from './tree.js';

/** The resolved data of one widget: one entry for each slot (`resolveSlots` of card 1.12). */
export type InstanceSlots = Readonly<Record<string, SlotState<unknown> | SlotState<unknown>[]>>;

/** The resolved data of a dashboard, by instance (ADR-0003). */
export type DashboardSlots = ReadonlyMap<WidgetInstanceId, InstanceSlots>;

export type RenderOptions = {
  /** The widgets, injected: the renderer never imports `widgets` (ADR-0015). */
  readonly registry: WidgetRegistry;
  readonly theme: Theme;
  /** The result of `loadFonts()`, the same list for each render. */
  readonly fonts: readonly RendererFont[];
  /** The `Assets` of one widget: its local files and the images of its data. */
  readonly assetsFor: (instance: WidgetInstance) => Assets;
  readonly ctx: Ctx;
  /** The rasterize port, injected (`resvgRasterize` of `@magicdashboard/renderer/resvg` by default) [PROPOSED, ADR-0003]. */
  readonly rasterize: Rasterize;
  /**
   * Called when a tile fails and `renderDashboard` draws its error tile, so that the composition
   * root can record which instance failed [PROPOSED, ADR-0018]. The error can contain secrets
   * (for example a message of a provider): never log or publish its message as it is.
   */
  readonly onTileError?: (instanceId: WidgetInstanceId, error: unknown) => void;
  /**
   * The tiles that are not drawn again: the coordinator keeps the pixels that the panel shows
   * (the redraw rules of ADR-0031 [PROPOSED]). The tile must be of the same instance and box.
   */
  readonly reuse?: ReadonlyMap<WidgetInstanceId, Tile>;
  /** Called with each tile of the frame (drawn, error or reused), in the order of the widgets. */
  readonly onTile?: (instanceId: WidgetInstanceId, tile: Tile) => void;
};

/** A widget tree that has an element, an attribute or an image source outside the allowlist. */
export class DisallowedTreeError extends Error {
  readonly found: readonly Disallowed[];
  constructor(found: readonly Disallowed[]) {
    super(`The widget tree is not allowed: ${found.map((item) => JSON.stringify(item)).join(', ')}`);
    this.name = 'DisallowedTreeError';
    this.found = found;
  }
}

// Satori keeps its parsed fonts for the identity of the font list: one list for each
// `loadFonts()` result. Each font is registered two times: with its family (so that
// `fontWeight` selects the file) and with its `FontId` (so that a widget can write
// `fontFamily: theme.fonts.display`) [PROPOSED, ADR-0018].
const satoriFontLists = new WeakMap<readonly RendererFont[], Font[]>();
const satoriFonts = (fonts: readonly RendererFont[]): Font[] => {
  let list = satoriFontLists.get(fonts);
  if (list === undefined) {
    list = fonts.flatMap((font) => [font.family, font.id].map((name) => ({ name, data: font.data, weight: font.weight, style: font.style })));
    satoriFontLists.set(fonts, list);
  }
  return list;
};

const bodyFontOf = (options: RenderOptions): RendererFont => {
  const font = options.fonts.find((candidate) => candidate.id === options.theme.fonts.body);
  if (font === undefined) throw new Error(`The body font "${options.theme.fonts.body}" of the theme is not in the loaded fonts`);
  return font;
};

/** Draws an expanded tree of `size` with Satori and the rasterize port. */
const draw = async (tree: readonly ExpandedNode[], size: Size, options: RenderOptions): Promise<Uint8Array> => {
  const font = bodyFontOf(options);
  // The root sets the defaults of the tile: the body font of the theme and the `fg` color.
  // Its background is transparent, so the composition shows what is under the tile.
  const root = {
    type: 'div',
    props: {
      style: { display: 'flex', width: size.w, height: size.h, fontFamily: font.family, fontWeight: font.weight, color: options.theme.colors.fg },
      children: tree,
    },
    key: null,
  };
  // Satori's types expect a React node; the tree has the same shape.
  const svg = await satori(root as Parameters<typeof satori>[0], { width: size.w, height: size.h, fonts: satoriFonts(options.fonts) });
  const rgba = options.rasterize(svg, size.w, size.h);
  if (rgba.length !== size.w * size.h * 4) throw new RangeError(`rasterize returned ${rgba.length} bytes for ${size.w}×${size.h}`);
  return rgba;
};

/** Records each `src` that `assets` returns, so the allowlist can accept only those. */
const recordingAssets = (assets: Assets): { assets: Assets; srcs: Set<string> } => {
  const srcs = new Set<string>();
  const record = <T extends string | null>(src: T): T => {
    if (src !== null) srcs.add(src);
    return src;
  };
  return { assets: { resolve: (ref) => record(assets.resolve(ref)), local: (file) => record(assets.local(file)) }, srcs };
};

const CANVAS_WIDTH = 800;
const CANVAS_HEIGHT = 480;

/**
 * The size of the tile of an instance. A box larger than the canvas is an error before Satori
 * and the rasterizer allocate its pixels (`w × h × 4` bytes): the Pi 2 has 1 GB of RAM
 * [PROPOSED, ADR-0018].
 */
const sizeOf = (instance: WidgetInstance): Size => {
  const { w, h } = instance.layout;
  if (w > CANVAS_WIDTH || h > CANVAS_HEIGHT) throw new RangeError(`The box ${w}×${h} of ${instance.instanceId} is larger than the ${CANVAS_WIDTH}×${CANVAS_HEIGHT} canvas`);
  return { w, h };
};


const tileOf = (instance: WidgetInstance, rgba: Uint8Array): Tile => ({
  x: instance.layout.x,
  y: instance.layout.y,
  w: instance.layout.w,
  h: instance.layout.h,
  zIndex: instance.layout.zIndex,
  instanceId: instance.instanceId,
  rgba,
});

/** A tile that the renderer draws itself, with the unsynced indicator of the SDK. */
const ownTile = (content: JsxElement, size: Size, options: RenderOptions): readonly ExpandedNode[] =>
  expand(withUnsyncedIndicator(content, { size, theme: options.theme, ctx: options.ctx }));

/**
 * Draws one widget instance to an RGBA tile of its box. A `widgetType` that is not in the
 * registry, or a `widgetVersion` newer than the widget of the registry, gives the "not
 * available" tile. The `config` is parsed with the schema of the
 * widget, so `render` receives its output (defaults included) [PROPOSED, ADR-0018]. It throws
 * when the box is larger than the canvas, when the config does not parse, when the widget throws, when the tree is outside the
 * allowlist (`DisallowedTreeError`) or when Satori or the rasterizer fail: `renderDashboard`
 * draws an error tile for it, and the `plugin-testing` kit finds the broken widget.
 */
export const renderTile = async (instance: WidgetInstance, data: InstanceSlots, options: RenderOptions): Promise<Tile> => {
  const size = sizeOf(instance);
  const { theme, ctx } = options;
  const def = options.registry.get(instance.widgetType);
  // A saved `widgetVersion` newer than the code is also "not available" (ADR-0011, card 1.12):
  // the old code must not draw data of a newer version.
  if (def === undefined || instance.widgetVersion > def.version) return tileOf(instance, await draw(ownTile(NotAvailableTile({ size, theme, ctx }), size, options), size, options));
  const { assets, srcs } = recordingAssets(options.assetsFor(instance));
  const config = def.config.parse(instance.config);
  const tree = expand(renderWidget(def, { data: data as never, config, size, theme, assets, ctx }));
  const found = findDisallowed(tree, srcs);
  if (found.length > 0) throw new DisallowedTreeError(found);
  return tileOf(instance, await draw(tree, size, options));
};

/**
 * The error tile of an instance whose widget failed: a fixed text, never the error message. It
 * has the size of the part of the box on the canvas, so it is never larger than the canvas.
 */
const errorTile = async (instance: WidgetInstance, options: RenderOptions): Promise<Tile> => {
  const { x, y, w, h } = instance.layout;
  const size = { w: Math.min(w, CANVAS_WIDTH - x), h: Math.min(h, CANVAS_HEIGHT - y) };
  const content = ErrorTile({ size, theme: options.theme, ctx: options.ctx, error: { code: 'unknown', message: '' } });
  return { ...tileOf(instance, await draw(ownTile(content, size, options), size, options)), ...size };
};

/**
 * Draws a dashboard to an 800×480 RGB `Frame` (ADR-0003): one tile for each widget, composed
 * on the background token of the canvas by `zIndex` (tie broken by `instanceId`). A widget
 * that fails gives its error tile and the other tiles do not change; if the error tile also
 * fails, the box shows the background. Only a box that is fully inside the frame is drawn
 * (`isOnPanel`, ADR-0026): a box on the pasteboard, also one that is partly inside the frame, is
 * not, so the panel never shows a cut widget. The same input gives the
 * same bytes. `slots` is already resolved: the renderer does not import `capabilities`.
 */
export const renderDashboard = async (dashboard: Dashboard, slots: DashboardSlots, options: RenderOptions): Promise<Frame> => {
  bodyFontOf(options);
  const tiles: Tile[] = [];
  // One tile after the other: the Pi 2 has 1 GB of RAM (ADR-0010).
  for (const instance of dashboard.widgets) {
    // A box on the pasteboard is not on the panel (ADR-0026): not drawn, and no memory for its pixels.
    if (!isOnPanel(instance.layout)) continue;
    let tile: Tile | undefined = options.reuse?.get(instance.instanceId);
    if (tile === undefined) {
      try {
        tile = await renderTile(instance, slots.get(instance.instanceId) ?? {}, options);
      } catch (error) {
        options.onTileError?.(instance.instanceId, error);
        // If the error tile also fails (for example in the rasterizer), the box shows the
        // background: one instance never stops the frame [PROPOSED, ADR-0018].
        try {
          tile = await errorTile(instance, options);
        } catch {
          // Nothing to draw; `onTileError` already received the first error.
        }
      }
    }
    if (tile === undefined) continue;
    tiles.push(tile);
    options.onTile?.(instance.instanceId, tile);
  }
  return composeFrame(tiles, rgbOf(options.theme.colors[dashboard.canvas.background]));
};
