import { marketQuote, quoteWindows } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, fmt, frameConfig, slot, tileFrame, z, type Size, type TileFrame, movedBy } from '@magicdashboard/sdk/widget';
import type { Ctx, Theme } from '@magicdashboard/types';
import { el, svg, type BoxElement, type Child, type ImageElement, type SvgElement } from './element.js';

// `price` widget: the price of one asset (ADR-0011). Three layouts [PROPOSED, ADR-0024], each a
// function of the same props (P-0001):
// - `simple` (the default, ADR-0023 "Panel tiles"): a header with the icon and the symbol, the
//   price in the display font and the change of one window with ▲/▼ in `positive`/`negative`.
// - `chart`: the header with the change on the right, the price, and a line chart of the
//   `history` of the window (the 24h history for the 1h window), with a dashed line at the first
//   price. With no history for the window, the tile is `simple`.
// - `changes`: the header, the price and one line for each window of the data (1h, 24h, 7d, 30d).
// The border comes from `frame` (`tileFrame` of the SDK). `StaleBadge` when the data is stale. The
// content starts at the top left, so the tiles of one row line up.

type Quote = z.output<typeof marketQuote.data>;
type Window = (typeof quoteWindows)[number];
type HistoryWindow = Exclude<Window, '1h'>;

/** Average advance of a character of Inter Bold, in em, with a margin (digits are ~0.6 em). */
const charWidthEm = 0.66;
const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;
/** The smallest chart that still shows a shape. */
const minChartHeight = 24;

const layouts = ['simple', 'chart', 'changes'] as const;
type LayoutName = (typeof layouts)[number];

const config = z.object({
  layout: z
    .enum(layouts)
    .default('simple')
    .meta({ title: 'Layout', description: 'Simple: the price and one change. Chart: the price and a chart of the window. Changes: the change of each window.' }),
  changeWindow: z.enum(quoteWindows).default('24h').meta({ title: 'Change window', description: 'The window of the change and of the chart.' }),
  frame: frameConfig,
});
type Config = z.output<typeof config>;

/** The props of one layout: the data, the frame and the texts that each layout uses. */
type LayoutProps = {
  quote: Quote;
  config: Config;
  frame: TileFrame;
  theme: Theme;
  ctx: Ctx;
  priceText: string;
  icon: (size: number) => ImageElement | null;
  badge: Child | null;
};

/** The largest price font for `content` that fits `priceText` in the width and `height` in the height. */
const priceFontOf = (content: Size, priceText: string, height: number, scale: number): number => {
  const byHeight = height / lineHeight;
  const byWidth = content.w / (Math.max(1, [...priceText].length) * charWidthEm);
  return Math.max(8, Math.floor(Math.min(byHeight, byWidth, Math.max(22, 44 * scale) * 1.5)));
};

/** The text, the arrow and the color of a percent change. A change that rounds to 0 ("0%") has no arrow and is `muted`. */
const changeOf = (ctx: Ctx, theme: Theme, value: number): { text: string; color: string } => {
  // `fmt.percent` writes Latin digits in each locale.
  const text = fmt.percent(ctx, value);
  const direction = /[1-9]/.test(text) ? Math.sign(value) : 0;
  const color = direction > 0 ? theme.colors.positive : direction < 0 ? theme.colors.negative : theme.colors.muted;
  const arrow = direction > 0 ? '▲ ' : direction < 0 ? '▼ ' : '';
  return { text: `${arrow}${text}`, color };
};

/** The header: the icon (if the data has one) and the symbol, one line (a long symbol ends in "…"), and an optional item on the right. */
const header = ({ quote, frame, theme, icon }: LayoutProps, right: Child | null): BoxElement => {
  const iconSize = Math.round(frame.label * lineHeight);
  const image = icon(iconSize);
  return el(
    'div',
    { display: 'flex', alignItems: 'center', flexShrink: 0, fontSize: frame.label, lineHeight, color: theme.colors.fg, whiteSpace: 'nowrap', overflow: 'hidden' },
    image === null ? null : el('div', { display: 'flex', flexShrink: 0, marginRight: Math.round(frame.label / 3) }, image),
    el('span', { fontFamily: theme.fonts.display, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flexGrow: 1 }, quote.symbol),
    right,
  );
};

const priceLine = ({ theme, priceText }: LayoutProps, size: number): BoxElement =>
  el('div', { display: 'flex', flexShrink: 0, fontFamily: theme.fonts.display, fontSize: size, lineHeight, color: theme.colors.fg, whiteSpace: 'nowrap' }, priceText);

/** The change of a window and its name, as one line. */
const changeLine = (props: LayoutProps, window: Window, value: number, size: number): BoxElement => {
  const { text, color } = changeOf(props.ctx, props.theme, value);
  return el(
    'div',
    { display: 'flex', alignItems: 'baseline', flexShrink: 0, fontSize: size, lineHeight, whiteSpace: 'nowrap' },
    el('span', { color }, text),
    el('span', { color: props.theme.colors.muted, marginLeft: Math.round(size / 3) }, window),
  );
};

const simple = (props: LayoutProps): Child[] => {
  const { quote, config: { changeWindow }, frame, priceText, badge } = props;
  const value = quote.change[changeWindow];
  const small = Math.max(12, Math.round(18 * frame.scale));
  const used = frame.label * lineHeight + (value !== undefined ? small * lineHeight : 0) + (badge !== null ? badgeHeight : 0);
  const size = priceFontOf(frame.content, priceText, frame.content.h - used, frame.scale);
  return [header(props, null), priceLine(props, size), value === undefined ? null : changeLine(props, changeWindow, value, small), badge].filter((c) => c !== null);
};

/** The window of the chart: the window of the change, or 24h for 1h (the data has no 1h history). */
const chartWindowOf = (window: Window): HistoryWindow => (window === '1h' ? '24h' : window);

/** A line chart of `values` in a box of `w` × `h` px: the line in the color of the change, and a dashed line at the first value. */
const lineChart = (values: readonly number[], w: number, h: number, color: string, theme: Theme, stroke: number): SvgElement => {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || 1;
  const pad = stroke;
  const round = (n: number): number => Math.round(n * 10) / 10;
  const xOf = (index: number): number => round(pad + ((w - 2 * pad) * index) / (values.length - 1));
  const yOf = (value: number): number => round(pad + (h - 2 * pad) * (1 - (value - low) / span));
  const points = values.map((value, index) => `${xOf(index)},${yOf(value)}`).join(' ');
  // The reference: short dashes as one path (the allowlist has no `strokeDasharray`).
  const baseY = yOf(values[0] as number);
  const dash = Math.max(3, stroke * 2);
  const dashes: string[] = [];
  for (let x = pad; x < w - pad; x += dash * 2) dashes.push(`M ${round(x)} ${baseY} L ${round(Math.min(x + dash, w - pad))} ${baseY}`);
  return svg(
    'svg',
    { width: w, height: h, viewBox: `0 0 ${w} ${h}` },
    svg('path', { d: dashes.join(' '), fill: 'none', stroke: theme.colors.muted, strokeWidth: Math.max(1, Math.round(stroke / 2)) }),
    svg('polyline', { points, fill: 'none', stroke: color, strokeWidth: stroke }),
  );
};

const chart = (props: LayoutProps): Child[] => {
  const { quote, config: { changeWindow }, frame, theme, ctx, priceText, badge } = props;
  const window = chartWindowOf(changeWindow);
  const values = quote.history?.[window];
  const value = quote.change[window];
  const header1 = frame.label * lineHeight;
  const badgeSpace = badge !== null ? badgeHeight : 0;
  const free = frame.content.h - header1 - badgeSpace;
  if (values === undefined || free < minChartHeight * 2) return simple(props);
  const size = priceFontOf(frame.content, priceText, free * 0.42, frame.scale);
  const chartHeight = Math.floor(free - size * lineHeight - Math.round(frame.label / 4));
  if (chartHeight < minChartHeight) return simple(props);
  const change = value === undefined ? null : changeOf(ctx, theme, value);
  const stroke = Math.max(2, Math.round(3 * frame.chrome));
  const right =
    change === null
      ? el('span', { color: theme.colors.muted, flexShrink: 0, marginLeft: 8 }, window)
      : el(
          'span',
          { display: 'flex', flexShrink: 0, marginLeft: 8 },
          el('span', { color: change.color }, change.text),
          el('span', { color: theme.colors.muted, marginLeft: Math.round(frame.label / 3) }, window),
        );
  return [
    header(props, right),
    priceLine(props, size),
    el(
      'div',
      { display: 'flex', flexShrink: 0, marginTop: Math.round(frame.label / 4) },
      lineChart(values, frame.content.w, chartHeight, change?.color ?? theme.colors.fg, theme, stroke),
    ),
    badge,
  ].filter((c) => c !== null);
};

const changes = (props: LayoutProps): Child[] => {
  const { quote, config, frame, theme, priceText, badge } = props;
  const available = quoteWindows.filter((window) => quote.change[window] !== undefined);
  const small = Math.max(12, Math.round(16 * frame.chrome));
  const rowHeight = small * lineHeight + 2;
  const fixed = frame.label * lineHeight + (badge !== null ? badgeHeight : 0);
  // As rows when the price still has room for a line of the label size, else in one line.
  const asRows = frame.content.h - fixed - available.length * rowHeight >= frame.label * 2 * lineHeight;
  // In one line, only the windows that fit the width: the window of the config first, then the
  // others in their order. A window that does not fit is left out, not cut.
  const inlineWidth = (window: Window): number =>
    ([...window].length + [...changeOf(props.ctx, theme, quote.change[window] as number).text].length) * charWidthEm * small + small / 3 + small;
  const kept = new Set<Window>();
  let used = 0;
  for (const window of [...available].sort((a, b) => Number(b === config.changeWindow) - Number(a === config.changeWindow))) {
    if (!asRows && used + inlineWidth(window) > frame.content.w) continue;
    used += inlineWidth(window);
    kept.add(window);
  }
  const windows = available.filter((window) => kept.has(window));
  const listHeight = windows.length === 0 ? 0 : asRows ? windows.length * rowHeight : rowHeight;
  const size = priceFontOf(frame.content, priceText, frame.content.h - fixed - listHeight, frame.scale);
  const row = (window: Window): BoxElement => {
    const { text, color } = changeOf(props.ctx, theme, quote.change[window] as number);
    return asRows
      ? el(
          'div',
          { display: 'flex', justifyContent: 'space-between', flexShrink: 0, fontSize: small, lineHeight, paddingTop: 2, borderTop: `1px solid ${theme.colors.muted}`, whiteSpace: 'nowrap' },
          el('span', { color: theme.colors.muted }, window),
          el('span', { color, fontFamily: theme.fonts.display }, text),
        )
      : el(
          'div',
          { display: 'flex', flexShrink: 0, alignItems: 'baseline', fontSize: small, lineHeight, marginRight: small, whiteSpace: 'nowrap' },
          el('span', { color: theme.colors.muted, marginRight: Math.round(small / 3) }, window),
          el('span', { color }, text),
        );
  };
  const list = windows.length === 0 ? null : el('div', { display: 'flex', flexDirection: asRows ? 'column' : 'row', flexShrink: 0, overflow: 'hidden' }, ...windows.map(row));
  return [header(props, null), priceLine(props, size), list, badge].filter((c) => c !== null);
};

const layoutRenderers: Record<LayoutName, (props: LayoutProps) => Child[]> = { simple, chart, changes };

export default defineWidget({
  id: 'price',
  version: 1,
  name: { es: 'Precio de un activo', en: 'Asset price' },
  data: { quote: slot(marketQuote) },
  config,
  size: { min: { w: 160, h: 90 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  // The panel draws a new price only when it moved by 1 % or more from the shown price (ADR-0031 [PROPOSED]).
  redraw: { significant: movedBy(0.01, (value) => (value as Quote).price) },
  render: ({ data, config, size, theme: profileTheme, assets, ctx }) => {
    const state = data.quote;
    const quote = state.value;
    const frame = tileFrame({ frame: config.frame, size, theme: profileTheme });
    const theme = frame.theme;
    // The image address is the direct result of `assets.resolve` (ADR-0011); without an icon,
    // or when the server could not load it, the header has only the symbol.
    const iconSrc = quote.icon === undefined ? null : assets.resolve(quote.icon);
    const icon = (iconSize: number): ImageElement | null =>
      iconSrc === null ? null : { type: 'img', props: { src: iconSrc, width: iconSize, height: iconSize, style: { flexShrink: 0 } }, key: null };
    const props: LayoutProps = {
      quote,
      config,
      frame,
      theme,
      ctx,
      priceText: fmt.price(ctx, quote.price, quote.currency),
      icon,
      badge: StaleBadge({ state, theme, ctx, width: frame.content.w }),
    };
    const card = el('div', frame.style, frame.rule === null ? null : el('div', frame.rule), ...layoutRenderers[config.layout](props));
    return frame.outer === null ? card : el('div', frame.outer, card);
  },
});
