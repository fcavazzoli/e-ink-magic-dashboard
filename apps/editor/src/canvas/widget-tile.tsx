import { fileTheme } from '@magicdashboard/display';
import { fonts } from '@magicdashboard/fonts';
import { ErrorTile, renderWidget, type AnyWidget, type Assets, type Size } from '@magicdashboard/sdk/widget';
import type { Ctx, Theme } from '@magicdashboard/types';
import { memo, useMemo, type ReactNode } from 'react';

import type { DraftInstance } from './document';
import type { SlotData } from './slot-data';
import { toReactNode } from './widget-node';

/**
 * The theme of the canvas: the theme of the file profile [PROPOSED, ADR-0018, row "Editor
 * canvas"]. The canvas does not use the HAT (E) theme (`spectra6Theme`); the server preview
 * (card 1.32, `?profile=hat-e`) shows the PNG of the HAT (E) profile.
 */
const theme: Theme = fileTheme;

const bodyFont = fonts.find((font) => font.id === theme.fonts.body) ?? fonts[0];

/**
 * The assets of the canvas: no image yet [PROPOSED, ADR-0018, row "Editor canvas data"]. An
 * image of the data (`assets.resolve`) is an external `https:` URL that the CSP (`img-src 'self'
 * data: blob:`) blocks, and the editor does not download it; the widget draws its layout without
 * the image, as on the server when the image cache has no copy.
 */
const assets: Assets = { resolve: () => null, local: () => '' };
const noSources: ReadonlySet<string> = new Set();

/**
 * The React node of one widget. The conversion calls the function components of the tree, so it
 * is inside the `try` too: a nested component that fails gets the error tile, not a crash of the
 * editor route.
 */
const nodeOf = (instance: DraftInstance, widget: AnyWidget, data: SlotData, size: Size, ctx: Ctx): ReactNode => {
  try {
    const config = widget.config.parse(instance.config);
    return toReactNode(renderWidget(widget, { data, config, size, theme, assets, ctx }), noSources);
  } catch {
    // As the renderer of the server: a widget that fails gets the error tile, not a blank box.
    return toReactNode(ErrorTile({ size, theme, ctx, error: { code: 'unknown', message: 'The widget cannot draw this configuration.' } }), noSources);
  }
};

/**
 * One widget, drawn in the DOM with the same function as on the server (ADR-0011), with the
 * slot data of its data view (card 1.33): `renderWidget` applies the rules of a required slot,
 * so the widget gets only `ok` or `stale` there, and the SDK tiles show the other states. The tile root
 * is the root of the renderer: flex, the body font of the theme and the `fg` color; the class
 * `widget-tile` applies the Satori CSS reset to the tree (`styles.css`).
 */
export const WidgetTile = memo(function WidgetTile({
  instance,
  widget,
  data,
  w,
  h,
  ctx,
}: {
  instance: DraftInstance;
  widget: AnyWidget;
  data: SlotData;
  w: number;
  h: number;
  ctx: Ctx;
}) {
  const node = useMemo(() => nodeOf(instance, widget, data, { w, h }, ctx), [instance, widget, data, w, h, ctx]);
  return (
    <div
      className="widget-tile"
      style={{ width: w, height: h, fontFamily: bodyFont.family, fontWeight: bodyFont.weight, color: theme.colors.fg }}
    >
      {node}
    </div>
  );
});
