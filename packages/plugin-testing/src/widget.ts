import { fileTheme } from '@magicdashboard/display';
import {
  expand,
  findMissingGlyphs,
  findOffThemeColors,
  findTextLayoutProblems,
  loadFonts,
  renderTile,
  walkTexts,
  type ExpandedNode,
  type MissingGlyph,
  type OffThemeColor,
  type RenderOptions,
  type TextLayoutProblem,
} from '@magicdashboard/renderer';
import { resvgRasterize } from '@magicdashboard/renderer/resvg';
import { renderWidget, type AnyCapability, type AnyWidget, type Assets, type Size } from '@magicdashboard/sdk/widget';
import type { Ctx, SlotState, Theme, Tile, WidgetInstance } from '@magicdashboard/types';

// The first part of the widget kit (card 1.11): one widget, one case, a real render through
// `renderTile` and the tree checks of the renderer. The kit of card 1.35 (`widget-kit.ts`,
// `golden.ts`) uses it for all the cases [PROPOSED, ADR-0018].

/** The fixed wall-clock time of the kit: a widget test cannot use `Date` (lint of card 1.4). */
export const kitNow = '2026-12-04T12:00:00Z';

/** A synced `Ctx` at `kitNow` (or at `now`) in a locale and a time zone. */
export const ctxAt = ({ locale = 'en-US', timeZone = 'UTC', now = kitNow }: { locale?: string; timeZone?: string; now?: string } = {}): Ctx => ({
  now: new Date(now),
  locale,
  timeZone,
});

/** A `Ctx` with an unsynced clock (`now = null`). */
export const unsyncedCtx = ({ locale = 'en-US', timeZone = 'UTC' }: { locale?: string; timeZone?: string } = {}): Ctx => ({ now: null, locale, timeZone });

/** An 8×8 PNG, the image that `testAssets` gives for each data image. */
export const testImageSrc =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEElEQVR4XmP4PlkKKxpiEgA+b2kBs+lgOwAAAABJRU5ErkJggg==';

/**
 * The `Assets` of the kit: each data image resolves to `testImageSrc` (a data URI, as on the
 * server). A local file is an error until a widget of the kit has one.
 */
export const testAssets: Assets = {
  resolve: () => testImageSrc,
  local: (file) => {
    throw new Error(`The kit has no local file "${file}"`);
  },
};

/** The `full` and `minimal` examples of a capability, parsed by its data schema. */
export const examplesOf = (capability: AnyCapability): { full: unknown; minimal: unknown } => ({
  full: capability.data.parse(capability.examples.full),
  minimal: capability.data.parse(capability.examples.minimal),
});

/** An `ok` slot with `value`, observed at `kitNow`. */
export const okSlot = <T>(value: T, observedAt: string = kitNow): SlotState<T> => ({ status: 'ok', value, observedAt });

/** A `stale` slot with `value`, observed at `observedAt`, with a failed last request. */
export const staleSlot = <T>(value: T, observedAt: string): SlotState<T> => ({
  status: 'stale',
  value,
  observedAt,
  lastError: { code: 'network', message: '' },
});

/** The minimum, default and maximum sizes of a widget, with their names. */
export const sizesOf = (widget: AnyWidget): [name: 'min' | 'default' | 'max', size: Size][] => [
  ['min', widget.size.min],
  ['default', widget.size.default],
  ['max', widget.size.max],
];

/** One case of a widget: its data by slot, its config (the schema adds the defaults) and its size. */
export type WidgetCase = {
  readonly data: Readonly<Record<string, SlotState<unknown> | SlotState<unknown>[]>>;
  readonly config?: unknown;
  readonly size: Size;
  readonly ctx?: Ctx;
  readonly assets?: Assets;
};

/** What the kit finds for one case. */
export type WidgetCaseResult = {
  /**
   * The expanded tree of `renderWidget`: the tree that the renderer checks and draws, with
   * each function component called and each fragment replaced by its children.
   */
  readonly tree: readonly ExpandedNode[];
  /** Each text of the expanded tree, in order (also the texts of function components). */
  readonly texts: readonly string[];
  /** The tile that `renderTile` drew with Satori and resvg. */
  readonly tile: Tile;
  readonly missingGlyphs: readonly MissingGlyph[];
  readonly offThemeColors: readonly OffThemeColor[];
  /** Each text that the panel does not show in full: outside the tile, clipped, shortened with an ellipsis or covered [PROPOSED, ADR-0024]. */
  readonly textLayout: readonly TextLayoutProblem[];
};

export type WidgetKit = {
  /** The theme of the kit: the theme of the file profile. */
  readonly theme: Theme;
  /**
   * Draws one case: `renderWidget` for the tree and its checks, and `renderTile` for a real
   * render. It rejects when `renderTile` throws (a config that does not parse, a tree outside
   * the allowlist, an error of Satori or of the rasterizer).
   */
  render(widget: AnyWidget, testCase: WidgetCase): Promise<WidgetCaseResult>;
};

/** Makes the kit. It reads the font files one time. */
export const createWidgetKit = async (): Promise<WidgetKit> => {
  const fonts = await loadFonts();
  const theme = fileTheme;
  return {
    theme,
    async render(widget, { data, config = {}, size, ctx = ctxAt(), assets = testAssets }) {
      const instance = {
        instanceId: 'kit',
        widgetType: widget.id,
        widgetVersion: widget.version,
        layout: { x: 0, y: 0, w: size.w, h: size.h, zIndex: 0 },
        config,
        bindings: {},
      } as unknown as WidgetInstance;
      const options: RenderOptions = {
        registry: { get: (type) => (type === widget.id ? widget : undefined), list: () => [widget] },
        theme,
        fonts,
        assetsFor: () => assets,
        ctx,
        rasterize: resvgRasterize,
      };
      const tile = await renderTile(instance, data, options);
      const tree = expand(renderWidget(widget, { data: data as never, config: widget.config.parse(config), size, theme, assets, ctx }));
      const texts: string[] = [];
      walkTexts(tree, (text) => texts.push(text));
      return {
        tree,
        texts,
        tile,
        missingGlyphs: findMissingGlyphs(tree),
        offThemeColors: findOffThemeColors(tree, theme),
        textLayout: await findTextLayoutProblems(tree, size, fonts, theme),
      };
    },
  };
};
