import { marketSentiment, sentimentBands } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, frameConfig, slot, tileFrame, z, type TileFrame } from '@magicdashboard/sdk/widget';
import type { Ctx, Theme } from '@magicdashboard/types';
import { el, svg, type BoxElement, type Child, type SvgElement } from './element.js';

// `fear-greed` widget [PROPOSED, ADR-0025]: a sentiment index from 0 to 100 (`market.sentiment`,
// for example the Crypto Fear & Greed Index). Two layouts, each a function of the same props
// (P-0001):
// - `gauge` (the default): a half circle in five bands with a needle at the value, then the value
//   and the name of its band.
// - `bar`: the value and the name of its band, then a bar in five bands with a mark at the value.
//   A `gauge` tile that is too low for a readable gauge is drawn as `bar`.
// Both always show the source of the data under the value ("Source: alternative.me"): the terms
// of the service require it next to the data. The colors of the bands come from the theme:
// `negative` for the two fear bands, `warning` for neutral, `positive` for the two greed bands,
// with a gap between the bands. The text is never cut (ADR-0024).

type Sentiment = z.output<typeof marketSentiment.data>;
type Band = (typeof sentimentBands)[number];
type Language = 'es' | 'en';

const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;
const boldWidthEm = 0.66;
const regularWidthEm = 0.6;

const texts = {
  es: {
    title: 'Miedo y codicia',
    source: (name: string) => `Fuente: ${name}`,
    bands: { 'extreme-fear': 'Miedo extremo', fear: 'Miedo', neutral: 'Neutral', greed: 'Codicia', 'extreme-greed': 'Codicia extrema' },
  },
  en: {
    title: 'Fear & Greed',
    source: (name: string) => `Source: ${name}`,
    bands: { 'extreme-fear': 'Extreme fear', fear: 'Fear', neutral: 'Neutral', greed: 'Greed', 'extreme-greed': 'Extreme greed' },
  },
} as const;

/** Spanish for an `es` locale, English for any other locale (the rule of the SDK texts, ADR-0018). */
const languageOf = (ctx: Ctx): Language => (ctx.locale.toLowerCase().split('-')[0] === 'es' ? 'es' : 'en');

/** The limits of the five bands on the scale, as the drawing shows them (the band of the value comes from the data). */
const bandLimits = [0, 25, 47, 55, 76, 100] as const;

const colorOf = (theme: Theme, band: Band): string =>
  band === 'extreme-fear' || band === 'fear' ? theme.colors.negative : band === 'neutral' ? theme.colors.warning : theme.colors.positive;

/** The color of the value and of the name of its band: as the band, but `fg` for neutral (yellow text on white is not readable on the panel). */
const textColorOf = (theme: Theme, band: Band): string => (band === 'neutral' ? theme.colors.fg : colorOf(theme, band));

const layouts = ['gauge', 'bar'] as const;
type LayoutName = (typeof layouts)[number];

const config = z.object({
  label: z.string().max(40).default('').meta({ title: 'Label', description: 'The text of the header line. Empty: the name of the index in the language of the device.' }),
  layout: z.enum(layouts).default('gauge').meta({ picker: 'preview', title: 'Layout', description: 'Gauge: a half circle with a needle. Bar: a horizontal bar, for a low tile.' }),
  frame: frameConfig,
});
type Config = z.output<typeof config>;

type LayoutProps = {
  data: Sentiment;
  config: Config;
  frame: TileFrame;
  theme: Theme;
  language: Language;
  label: string;
  /** The text size and the lines of the label: the label size of the frame, or smaller (to 12 px) on up to 2 lines, so the label is not cut. */
  labelSize: number;
  labelLines: number;
  badge: Child | null;
};

/** The largest label size, from the label size of the frame down to 12 px, at which `label` fits `width` on 1 line, else on 2 lines. */
const labelLayoutOf = (label: string, width: number, start: number): { labelSize: number; labelLines: number } => {
  for (const lines of [1, 2])
    for (let size = start; size >= 12; size -= 1) if (widthOf(label, boldWidthEm, size) <= width * lines * (lines === 1 ? 1 : 0.9)) return { labelSize: size, labelLines: lines };
  return { labelSize: 12, labelLines: 2 };
};

const widthOf = (text: string, em: number, size: number): number => [...text].length * em * size;

const labelLine = ({ theme, label, labelSize, labelLines }: LayoutProps): BoxElement =>
  el(
    'div',
    { display: 'flex', flexShrink: 0, fontFamily: theme.fonts.display, fontSize: labelSize, lineHeight, color: theme.colors.fg, ...(labelLines === 1 ? { whiteSpace: 'nowrap' } : {}) },
    label,
  );

/**
 * The value, the name of its band and the source: the value and the band in one line when they fit
 * the width, else the band under the value. The source is always the last line.
 */
const valueBlock = (props: LayoutProps, big: number, small: number, inline: boolean, align: 'center' | 'flex-start'): BoxElement => {
  const { data, theme, language } = props;
  const color = textColorOf(theme, data.band);
  const value = el('span', { fontFamily: theme.fonts.display, fontSize: big, lineHeight, color }, String(data.value));
  const band = el('span', { fontSize: small, lineHeight, color, ...(inline ? { marginLeft: Math.round(small / 2) } : {}) }, texts[language].bands[data.band]);
  return el(
    'div',
    { display: 'flex', flexDirection: 'column', alignItems: align, flexShrink: 0, whiteSpace: 'nowrap' },
    inline ? el('div', { display: 'flex', alignItems: 'baseline' }, value, band) : el('div', { display: 'flex', flexDirection: 'column', alignItems: align }, value, band),
    el('span', { fontSize: Math.max(12, Math.round(small * 0.8)), lineHeight, color: theme.colors.muted }, texts[language].source(data.source)),
  );
};

/** The height of `valueBlock` and whether the value and the band are on one line, for the width `w`. */
const valueBlockSize = (props: LayoutProps, big: number, small: number, w: number): { h: number; inline: boolean; w: number } => {
  const band = texts[props.language].bands[props.data.band];
  const sourceSize = Math.max(12, Math.round(small * 0.8));
  const sourceW = widthOf(texts[props.language].source(props.data.source), regularWidthEm, sourceSize);
  const inlineW = widthOf(String(props.data.value), boldWidthEm, big) + small / 2 + widthOf(band, regularWidthEm, small);
  const inline = inlineW <= w;
  const textW = Math.max(inline ? inlineW : Math.max(widthOf(String(props.data.value), boldWidthEm, big), widthOf(band, regularWidthEm, small)), sourceW);
  return { h: Math.ceil(big * lineHeight + (inline ? 0 : small * lineHeight) + sourceSize * lineHeight) + 1, inline, w: textW };
};

/** A point on the half circle: value 0 is on the left, 100 on the right. */
const pointOf = (cx: number, cy: number, r: number, value: number): [number, number] => {
  const angle = Math.PI * (1 - value / 100);
  const round = (n: number): number => Math.round(n * 10) / 10;
  return [round(cx + r * Math.cos(angle)), round(cy - r * Math.sin(angle))];
};

/** The gauge in a box of `w` × `h` px: the five bands as arcs, and the needle at `value`. */
const gaugeSvg = (theme: Theme, value: number, w: number, h: number, r: number, thick: number): SvgElement => {
  const cx = w / 2;
  const cy = h - Math.max(3, thick / 3);
  const gap = 1.2; // in units of the scale, on each side of a limit
  const arcs = bandLimits.slice(0, -1).map((from, index) => {
    const to = bandLimits[index + 1] as number;
    const [x1, y1] = pointOf(cx, cy, r, index === 0 ? from : from + gap);
    const [x2, y2] = pointOf(cx, cy, r, index === bandLimits.length - 2 ? to : to - gap);
    const band = sentimentBands[index] as Band;
    return svg('path', { d: `M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}`, fill: 'none', stroke: colorOf(theme, band), strokeWidth: thick });
  });
  const [nx, ny] = pointOf(cx, cy, r - thick * 0.2, value);
  const hub = Math.max(3, Math.round(thick / 2.5));
  return svg(
    'svg',
    { width: w, height: h, viewBox: `0 0 ${w} ${h}` },
    ...arcs,
    svg('path', { d: `M ${cx} ${cy} L ${nx} ${ny}`, fill: 'none', stroke: theme.colors.fg, strokeWidth: Math.max(2, Math.round(thick / 4)) }),
    svg('circle', { cx, cy, r: hub, fill: theme.colors.fg }),
  );
};

/** The bar in a box of `w` × `h` px: the five bands, and a triangle over the bar at `value`. */
const barSvg = (theme: Theme, value: number, w: number, h: number): SvgElement => {
  const mark = Math.max(6, Math.round(h * 0.45));
  const barY = mark + 2;
  const barH = h - barY;
  const gap = 2;
  const round = (n: number): number => Math.round(n * 10) / 10;
  const xOf = (v: number): number => round(mark / 2 + ((w - mark) * v) / 100);
  const rects = bandLimits.slice(0, -1).map((from, index) => {
    const to = bandLimits[index + 1] as number;
    const x1 = xOf(from) + (index === 0 ? 0 : gap / 2);
    const x2 = xOf(to) - (index === bandLimits.length - 2 ? 0 : gap / 2);
    return svg('rect', { x: x1, y: barY, width: round(x2 - x1), height: barH, fill: colorOf(theme, sentimentBands[index] as Band) });
  });
  const x = xOf(value);
  return svg(
    'svg',
    { width: w, height: h, viewBox: `0 0 ${w} ${h}` },
    ...rects,
    svg('path', { d: `M ${round(x - mark / 2)} 0 L ${round(x + mark / 2)} 0 L ${x} ${mark} Z`, fill: theme.colors.fg }),
  );
};

/** The free height under the label line and over the badge. */
const bodyOf = ({ frame, labelSize, labelLines, badge }: LayoutProps): number => frame.content.h - Math.ceil(labelSize * lineHeight * labelLines) - 4 - (badge !== null ? badgeHeight : 0);

const bar = (props: LayoutProps): (Child | null)[] => {
  const { frame, theme, data, badge } = props;
  const body = bodyOf(props);
  const small = Math.max(12, Math.round(16 * frame.chrome));
  const barH = Math.max(12, Math.round(small * 1.1));
  // The largest value text that fits the height left by the bar.
  let big = Math.max(small, Math.min(Math.round(40 * frame.scale), 64));
  let block = valueBlockSize(props, big, small, frame.content.w);
  while (big > small && (block.h + barH + 6 > body || block.w > frame.content.w)) {
    big -= 1;
    block = valueBlockSize(props, big, small, frame.content.w);
  }
  return [
    labelLine(props),
    valueBlock(props, big, small, block.inline, 'flex-start'),
    el('div', { display: 'flex', flexShrink: 0, marginTop: 6 }, barSvg(theme, data.value, Math.floor(frame.content.w), barH)),
    badge,
  ];
};

const gauge = (props: LayoutProps): (Child | null)[] => {
  const { frame, theme, data, badge } = props;
  const body = bodyOf(props);
  const small = Math.max(12, Math.round(16 * frame.chrome));
  // The value starts at 18 % of the width (at least the size of the scale): the loop makes it smaller until the gauge fits.
  let big = Math.max(small, Math.min(Math.max(Math.round(36 * frame.scale), Math.round(frame.content.w * 0.18)), 72));
  // The gauge takes the height that the value block leaves; its radius is limited by the width too.
  for (; big >= small; big -= 1) {
    const block = valueBlockSize(props, big, small, frame.content.w);
    const gaugeH = body - block.h - 4;
    // The gauge box is r + thick / 2 + (thick / 3 + 2) high and 2r + thick + 2 wide, with thick = 0.2 r.
    const r = Math.floor(Math.min((frame.content.w - 2) / 2.2, (gaugeH - 5) / 1.17));
    const thick = Math.max(6, Math.round(r * 0.2));
    const outer = r + thick / 2;
    if (block.w <= frame.content.w && outer >= 36 && outer + Math.max(3, thick / 3) + 2 <= gaugeH) {
      const w = Math.ceil(2 * outer + 2);
      const h = Math.ceil(outer + Math.max(3, thick / 3) + 2);
      return [
        labelLine(props),
        el(
          'div',
          { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexGrow: 1, minHeight: 0 },
          el('div', { display: 'flex', flexShrink: 0, width: w, height: h }, gaugeSvg(theme, data.value, w, h, r, thick)),
          el('div', { display: 'flex', flexShrink: 0, marginTop: 4 }, valueBlock(props, big, small, block.inline, 'center')),
        ),
        badge,
      ];
    }
  }
  return bar(props);
};

const layoutRenderers: Record<LayoutName, (props: LayoutProps) => (Child | null)[]> = { gauge, bar };

export default defineWidget({
  id: 'fear-greed',
  version: 1,
  name: { es: 'Miedo y codicia', en: 'Fear & Greed' },
  data: { index: slot(marketSentiment) },
  config,
  size: { min: { w: 160, h: 120 }, default: { w: 240, h: 200 }, max: { w: 800, h: 480 } },
  // The index changes once a day; one hour keeps the tile close to the service.
  freshness: { maxAgeMs: 60 * 60_000 },
  render: ({ data, config, size, theme: profileTheme, ctx }) => {
    const state = data.index;
    const frame = tileFrame({ frame: config.frame, size, theme: profileTheme });
    const theme = frame.theme;
    const language = languageOf(ctx);
    const label = config.label.trim() === '' ? texts[language].title : config.label.trim();
    const props: LayoutProps = { data: state.value, config, frame, theme, language, label, ...labelLayoutOf(label, frame.content.w, frame.label), badge: StaleBadge({ state, theme, ctx, width: frame.content.w }) };
    const children = layoutRenderers[config.layout](props).filter((child): child is Child => child !== null);
    const card = el('div', frame.style, frame.rule === null ? null : el('div', frame.rule), ...children);
    return frame.outer === null ? card : el('div', frame.outer, card);
  },
});
