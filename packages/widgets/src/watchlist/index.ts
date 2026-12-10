import { marketQuote, quoteWindows } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, fmt, frameConfig, slot, tileFrame, z, type TileFrame, movedBy } from '@magicdashboard/sdk/widget';
import type { Ctx, SlotState, Theme } from '@magicdashboard/types';
import { el, svg, type BoxElement, type Child } from './element.js';

// `watchlist` widget [PROPOSED, ADR-0025]: a table of the quotes of several assets, one row for
// each binding of its `many` slot of `market.quote` (no new capability). A header line with the
// label and the window of the change, then one row for each quote: the symbol, the price, the
// change of the window (▲/▼ in `positive`/`negative`) and a small chart of the `history` of the
// window. Text is never cut (ADR-0024): when the tile is narrow, the widget leaves out the chart
// first, then makes the text smaller (to 12 px), then leaves out the change. When the rows do not
// fit the height, the last row is "+N more". Each item of the slot can be in any state (ADR-0011):
// a row that is loading, in error or unbound says so. `StaleBadge` when a quote is stale.

type Quote = z.output<typeof marketQuote.data>;
type Window = (typeof quoteWindows)[number];
type Language = 'es' | 'en';

/** The most rows: 8 quotes fill an 800 × 480 tile at a readable size. */
const MAX_QUOTES = 8;
const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;
/** Space between two rows: 2 px above and below the text and a 1 px rule. */
const rowExtra = 5;
const minText = 12;
/** Average advance of a character in em, a little wide on purpose: a value is never cut. */
const boldWidthEm = 0.66;
const regularWidthEm = 0.6;

const texts = {
  es: { name: 'Lista de seguimiento', loading: 'Cargando…', error: 'Sin datos: error', unbound: 'Sin proveedor', more: (n: number) => `+${n} más` },
  en: { name: 'Watchlist', loading: 'Loading…', error: 'No data: error', unbound: 'No provider', more: (n: number) => `+${n} more` },
} as const;

/** Spanish for an `es` locale, English for any other locale (the rule of the SDK texts, ADR-0018). */
const languageOf = (ctx: Ctx): Language => (ctx.locale.toLowerCase().split('-')[0] === 'es' ? 'es' : 'en');

const config = z.object({
  label: z.string().max(40).default('').meta({ title: 'Label', description: 'The text of the header line. Empty: the name of the widget.' }),
  changeWindow: z.enum(quoteWindows).default('24h').meta({ title: 'Change window', description: 'The window of the change and of the chart of each row.' }),
  chart: z.boolean().default(true).meta({ title: 'Chart', description: 'A small chart of the window in each row, when there is room.' }),
  frame: frameConfig,
});
type Config = z.output<typeof config>;

/** The text, the arrow and the color of a percent change. A change that rounds to 0 ("0%") has no arrow and is `muted`. */
const changeOf = (ctx: Ctx, theme: Theme, value: number): { text: string; color: string } => {
  const text = fmt.percent(ctx, value);
  const direction = /[1-9]/.test(text) ? Math.sign(value) : 0;
  const color = direction > 0 ? theme.colors.positive : direction < 0 ? theme.colors.negative : theme.colors.muted;
  const arrow = direction > 0 ? '▲ ' : direction < 0 ? '▼ ' : '';
  return { text: `${arrow}${text}`, color };
};

/** The window of the chart: the window of the change, or 24h for 1h (the data has no 1h history). */
const chartWindowOf = (window: Window): Exclude<Window, '1h'> => (window === '1h' ? '24h' : window);

const widthOf = (text: string, em: number, size: number): number => [...text].length * em * size;

/** One row as the widget draws it: the texts of a quote, or the text of a state. */
type Row =
  | { readonly kind: 'quote'; readonly symbol: string; readonly price: string; readonly change: { text: string; color: string } | null; readonly history: readonly number[] | null }
  | { readonly kind: 'state'; readonly text: string; readonly color: string };

const rowOf = (state: SlotState<Quote>, config: Config, ctx: Ctx, theme: Theme, language: Language): Row => {
  if (state.status === 'ok' || state.status === 'stale') {
    const quote = state.value;
    const value = quote.change[config.changeWindow];
    return {
      kind: 'quote',
      symbol: quote.symbol,
      price: fmt.price(ctx, quote.price, quote.currency),
      change: value === undefined ? null : changeOf(ctx, theme, value),
      history: quote.history?.[chartWindowOf(config.changeWindow)] ?? null,
    };
  }
  const t = texts[language];
  if (state.status === 'loading') return { kind: 'state', text: t.loading, color: theme.colors.muted };
  if (state.status === 'error') return { kind: 'state', text: t.error, color: theme.colors.negative };
  return { kind: 'state', text: t.unbound, color: theme.colors.muted };
};

/** The columns of the table at one text size; `null` widths are left out. */
type Columns = { readonly text: number; readonly symbol: number; readonly change: number | null; readonly chart: number | null; readonly gap: number };

/**
 * The columns of the table: the chart has priority over a large text, so the widget first tries
 * the chart from `start` down to 70 % of it; then the largest text from `start` down to 12 px
 * without the chart; at 12 px also without the change. The price column takes the rest.
 */
const columnsOf = (rows: readonly Row[], width: number, start: number, wantChart: boolean): Columns => {
  const quotes = rows.filter((row) => row.kind === 'quote');
  const states = rows.filter((row) => row.kind === 'state');
  const max = (values: number[]): number => (values.length === 0 ? 0 : Math.max(...values));
  const hasChart = wantChart && quotes.some((row) => row.history !== null);
  const hasChange = quotes.some((row) => row.change !== null);
  const top = Math.max(minText, start);
  const at = (text: number, withChange: boolean, withChart: boolean): Columns | null => {
    const gap = Math.max(6, Math.round(text * 0.6));
    const symbol = max(quotes.map((row) => widthOf(row.symbol, boldWidthEm, text)));
    const price = max(quotes.map((row) => widthOf(row.price, regularWidthEm, text)));
    const change = max(quotes.map((row) => (row.change === null ? 0 : widthOf(row.change.text, regularWidthEm, text))));
    const state = max(states.map((row) => widthOf(row.text, regularWidthEm, text)));
    const chart = Math.max(36, Math.round(text * 3.5));
    const used = symbol + gap + price + (withChange ? gap + change : 0) + (withChart ? gap + chart : 0);
    if (used > width || state > width) return null;
    return { text, symbol: Math.ceil(symbol), change: withChange ? Math.ceil(change) : null, chart: withChart ? chart : null, gap };
  };
  if (hasChart) {
    for (let text = top; text >= Math.max(minText, Math.floor(top * 0.7)); text -= 1) {
      const columns = at(text, hasChange, true);
      if (columns !== null) return columns;
    }
  }
  for (let text = top; text >= minText; text -= 1) {
    const columns = at(text, hasChange, false) ?? (text === minText ? at(text, false, false) : null);
    if (columns !== null) return columns;
  }
  return { text: minText, symbol: Math.ceil(max(quotes.map((row) => widthOf(row.symbol, boldWidthEm, minText)))), change: null, chart: null, gap: 6 };
};

/** A small line chart of `values` in `w` × `h` px, in the color of the change. */
const sparkline = (values: readonly number[], w: number, h: number, color: string, stroke: number): Child => {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || 1;
  const round = (n: number): number => Math.round(n * 10) / 10;
  const xOf = (index: number): number => round(stroke + ((w - 2 * stroke) * index) / (values.length - 1));
  const yOf = (value: number): number => round(stroke + (h - 2 * stroke) * (1 - (value - low) / span));
  const points = values.map((value, index) => `${xOf(index)},${yOf(value)}`).join(' ');
  return svg('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}` }, svg('polyline', { points, fill: 'none', stroke: color, strokeWidth: stroke }));
};

const rowStyle = (theme: Theme, columns: Columns, first: boolean, height: number) =>
  ({
    display: 'flex',
    alignItems: 'center',
    flexShrink: 0,
    height: height - 1,
    fontSize: columns.text,
    lineHeight,
    whiteSpace: 'nowrap',
    ...(first ? {} : { borderTop: `1px solid ${theme.colors.muted}` }),
  }) as const;

const drawRow = (row: Row, columns: Columns, theme: Theme, first: boolean, height: number): BoxElement => {
  if (row.kind === 'state') return el('div', rowStyle(theme, columns, first, height), el('span', { color: row.color }, row.text));
  const chartHeight = Math.max(8, Math.min(height - 8, Math.round(columns.text * 1.3)));
  const stroke = columns.text >= 20 ? 2 : 1.5;
  return el(
    'div',
    rowStyle(theme, columns, first, height),
    el('span', { width: columns.symbol, flexShrink: 0, fontFamily: theme.fonts.display, color: theme.colors.fg }, row.symbol),
    el('span', { display: 'flex', justifyContent: 'flex-end', flexGrow: 1, marginLeft: columns.gap, color: theme.colors.fg }, row.price),
    columns.change === null
      ? null
      : el('span', { display: 'flex', justifyContent: 'flex-end', width: columns.change, flexShrink: 0, marginLeft: columns.gap, color: row.change?.color ?? theme.colors.muted }, row.change?.text ?? ''),
    columns.chart === null
      ? null
      : el(
          'div',
          { display: 'flex', width: columns.chart, height: chartHeight, flexShrink: 0, marginLeft: columns.gap },
          row.history === null ? null : sparkline(row.history, columns.chart, chartHeight, row.change?.color ?? theme.colors.fg, stroke),
        ),
  );
};

/** The header line: the label on the left and the window of the change on the right. */
const headerLine = (frame: TileFrame, theme: Theme, label: string, window: string): BoxElement =>
  el(
    'div',
    { display: 'flex', alignItems: 'baseline', flexShrink: 0, fontSize: frame.label, lineHeight, whiteSpace: 'nowrap', marginBottom: 2 },
    el('span', { flexGrow: 1, fontFamily: theme.fonts.display, color: theme.colors.fg, overflow: 'hidden', textOverflow: 'ellipsis' }, label),
    el('span', { flexShrink: 0, marginLeft: 8, color: theme.colors.muted }, window),
  );

export default defineWidget({
  id: 'watchlist',
  version: 1,
  name: { es: 'Lista de seguimiento', en: 'Watchlist' },
  data: { quotes: slot(marketQuote, { many: true, max: MAX_QUOTES }) },
  config,
  size: { min: { w: 240, h: 100 }, default: { w: 400, h: 200 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  // The panel draws a new row only when it moved by 1 % or more from the price that the row shows: only the rows that moved change (ADR-0031 [PROPOSED]).
  redraw: { significant: movedBy(0.01, (value) => (value as Quote).price) },
  render: ({ data, config, size, theme: profileTheme, ctx }) => {
    const frame = tileFrame({ frame: config.frame, size, theme: profileTheme });
    const theme = frame.theme;
    const language = languageOf(ctx);
    const states = data.quotes;
    const stale = states.find((state) => state.status === 'stale');
    const badge = stale === undefined ? null : StaleBadge({ state: stale, theme, ctx, width: frame.content.w });
    const label = config.label.trim() === '' ? texts[language].name : config.label.trim();
    const all = states.map((state) => rowOf(state, config, ctx, theme, language));

    // The height for the rows, and the text size that fills it (at most 1.6 × the label).
    const body = frame.content.h - (frame.label * lineHeight + 2) - (badge !== null ? badgeHeight : 0);
    const rowHeightOf = (text: number): number => Math.ceil(text * lineHeight) + rowExtra;
    const start = Math.min(Math.round(frame.label * 1.6), Math.floor((body / all.length - rowExtra) / lineHeight));
    // The rows that fit at 12 px; when not all fit, the last place is "+N more".
    const fitting = Math.max(1, Math.floor(body / rowHeightOf(minText)));
    const shown = all.length <= fitting ? all : all.slice(0, Math.max(1, fitting - 1));
    const hidden = all.length - shown.length;
    const columns = columnsOf(shown, frame.content.w, Math.min(start, Math.floor((body / (shown.length + (hidden > 0 ? 1 : 0)) - rowExtra) / lineHeight)), config.chart);
    // The rows share the free height, up to 2.8 lines each, so a tall tile has no empty space at the bottom.
    const count = shown.length + (hidden > 0 ? 1 : 0);
    const height = Math.max(rowHeightOf(columns.text), Math.min(Math.floor(body / count), Math.round(columns.text * 2.8)));
    const rows = shown.map((row, index) => drawRow(row, columns, theme, index === 0, height));
    const more = hidden === 0 ? null : drawRow({ kind: 'state', text: texts[language].more(hidden), color: theme.colors.muted }, columns, theme, false, height);

    const card = el(
      'div',
      frame.style,
      frame.rule === null ? null : el('div', frame.rule),
      headerLine(frame, theme, label, config.changeWindow),
      ...rows,
      more,
      badge,
    );
    return frame.outer === null ? card : el('div', frame.outer, card);
  },
});
