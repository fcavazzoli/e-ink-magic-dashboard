import { timeClock } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, fmt, frameConfig, slot, tileFrame, z, type HourCycle, type TileFrame } from '@magicdashboard/sdk/widget';
import type { Ctx, Theme } from '@magicdashboard/types';
import { el, svg, type BoxElement, type Child, type SvgElement } from './element.js';

// `clock` widget (card 2.19 [PROPOSED]): the time of its `time.clock` slot (ADR-0011). The time
// comes from the data of the slot, never from `Date` or `ctx.now`: the data changes one time in
// each step of the query, so the frame changes, and the panel refreshes, at most one time in each
// step. `fmt` uses `ctx.locale` and `ctx.timeZone`; `hourCycle` selects the 12-hour or the
// 24-hour form (`auto`: the form of the locale).
// Five styles [PROPOSED, ADR-0024], each a function of the same props (P-0001):
// - `classic` (the default, ADR-0023 "Panel tiles"): the weekday, the time and the date, from the top left.
// - `digital`: the time in drawn seven-segment digits (no font is needed), and the date below.
// - `analog`: a drawn clock face with an hour and a minute hand, and the date on the right.
// - `calendar`: the weekday, the day of the month in large digits, the month, and the time.
// - `minimal`: only the time, as large as the tile permits, and the date below.
// With an unsynced clock (`ctx.now === null`) a widget shows no time (architecture §5,
// "Unsynced clock"): a value from before the boot would be wrong. The tile shows `--:--` (dashes
// in the digital style, no hands in the analog style) and no date; the SDK adds the "time not
// synced" indicator [PROPOSED, ADR-0018].

/** The text of the time when the clock of the device is not synchronized. */
const UNSYNCED_TIME_TEXT = '--:--';

/** Average advance of a character of Inter Bold, in em, with a margin (as the `price` widget). */
const charWidthEm = 0.66;
const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;

const styles = ['classic', 'digital', 'analog', 'calendar', 'minimal'] as const;
type StyleName = (typeof styles)[number];

const config = z.object({
  style: z
    .enum(styles)
    .default('classic')
    .meta({ picker: 'preview', title: 'Style', description: 'Classic: weekday, time and date. Digital: seven-segment digits. Analog: a clock face. Calendar: a calendar page. Minimal: only the time.' }),
  hourCycle: z.enum(['auto', '12h', '24h']).default('auto').meta({ title: 'Hour format', description: 'Auto: the form of the language of the device.' }),
  showDate: z.boolean().default(true).meta({ title: 'Show date', description: 'Show the weekday and the date.' }),
  frame: frameConfig,
});
type Config = z.output<typeof config>;

type LayoutProps = { time: string; synced: boolean; config: Config; frame: TileFrame; theme: Theme; ctx: Ctx; badge: Child | null };

const ellipsis = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;

/** The size of a text that fits `text` in the width `w` and the height `h` (one line). */
const fitText = (text: string, w: number, h: number): number => Math.max(8, Math.floor(Math.min(h / lineHeight, w / (Math.max(1, [...text].length) * charWidthEm))));

/** The hour cycle of `fmt` for the `hourCycle` of the config. */
const hourCycles = { auto: 'auto', '12h': 'h12', '24h': 'h23' } as const satisfies Record<Config['hourCycle'], HourCycle>;

const timeTextOf = ({ time, synced, config, ctx }: LayoutProps): string => (synced ? fmt.time(ctx, time, { hourCycle: hourCycles[config.hourCycle] }) : UNSYNCED_TIME_TEXT);

const classic = (props: LayoutProps): Child[] => {
  const { time, synced, config, frame, theme, ctx, badge } = props;
  const timeText = timeTextOf(props);
  const small = Math.max(12, Math.round(18 * frame.scale));
  const room = frame.content.h - (badge !== null ? badgeHeight : 0);
  // In a small tile the weekday and the date go first, so the time stays readable.
  const withDate = fitText(timeText, frame.content.w, room - (frame.label + small) * lineHeight);
  const showDate = config.showDate && synced && withDate >= small * 1.5;
  const size = showDate ? withDate : fitText(timeText, frame.content.w, room);
  const smallLine = { display: 'flex', fontSize: small, lineHeight, color: theme.colors.muted, ...ellipsis } as const;
  return [
    showDate ? el('div', { ...smallLine, fontSize: frame.label, fontFamily: theme.fonts.display, color: theme.colors.fg }, fmt.weekday(ctx, time)) : null,
    el('div', { display: 'flex', fontFamily: theme.fonts.display, fontSize: size, lineHeight, color: theme.colors.fg, whiteSpace: 'nowrap' }, timeText),
    showDate ? el('div', smallLine, fmt.date(ctx, time)) : null,
    badge,
  ].filter((c) => c !== null);
};

/** A centered column that takes the height of the tile. */
const centered = (...children: (Child | null)[]): BoxElement =>
  el('div', { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexGrow: 1, minHeight: 0 }, ...children);

/** The weekday and the date as one short line ("Wednesday, Dec 9, 2026" in the medium date form of the locale). */
/** Average width of a small text in em, for the choice of the date form (`charWidthEm` is for big digits). */
const textWidthEm = 0.6;

/** The date: with the full weekday when it fits the width, else with the short weekday, else without it. */
const dateLine = ({ time, ctx, theme, frame }: LayoutProps, size: number): BoxElement => {
  const forms = [`${fmt.weekday(ctx, time)}, ${fmt.date(ctx, time)}`, `${fmt.weekday(ctx, time, 'short')}, ${fmt.date(ctx, time)}`, fmt.date(ctx, time)];
  const text = forms.find((form) => [...form].length * textWidthEm * size <= frame.content.w) ?? forms[forms.length - 1]!;
  return el('div', { display: 'flex', fontSize: size, lineHeight, color: theme.colors.muted, ...ellipsis }, text);
};

const minimal = (props: LayoutProps): Child[] => {
  const { synced, config, frame, theme, badge } = props;
  const small = Math.max(12, Math.round(16 * frame.chrome));
  const timeText = timeTextOf(props);
  const room = frame.content.h - (badge !== null ? badgeHeight : 0);
  const withDate = fitText(timeText, frame.content.w, room - small * lineHeight);
  const showDate = config.showDate && synced && withDate >= small * 1.5;
  const size = showDate ? withDate : fitText(timeText, frame.content.w, room);
  return [
    centered(
      el('div', { display: 'flex', fontFamily: theme.fonts.display, fontSize: size, lineHeight: 1.05, color: theme.colors.fg, whiteSpace: 'nowrap' }, timeText),
      showDate ? dateLine(props, small) : null,
    ),
    badge,
  ].filter((c) => c !== null);
};

// The seven segments of a digit: a (top), b (upper right), c (lower right), d (bottom),
// e (lower left), f (upper left), g (middle). `-` is only g.
const segmentsOf: Readonly<Record<string, string>> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abged',
  '3': 'abgcd',
  '4': 'fgbc',
  '5': 'afgcd',
  '6': 'afgedc',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
  '-': 'g',
  ' ': '',
};

/** The proportions of a digit of height 1: its width, the thickness of a segment and the space between digits. */
const DIGIT = { w: 0.56, t: 0.14, space: 0.12 } as const;

/** A segment as a hexagon (pointed ends), horizontal or vertical, from `from` to `to` on its axis at `at`. */
const segmentPath = (horizontal: boolean, at: number, from: number, to: number, t: number): string => {
  const r = (n: number): number => Math.round(n * 10) / 10;
  const half = t / 2;
  const pts = horizontal
    ? [[from, at], [from + half, at - half], [to - half, at - half], [to, at], [to - half, at + half], [from + half, at + half]]
    : [[at, from], [at + half, from + half], [at + half, to - half], [at, to], [at - half, to - half], [at - half, from + half]];
  return `M ${pts.map(([x, y]) => `${r(x as number)} ${r(y as number)}`).join(' L ')} Z`;
};

/** The path of one digit with its top left at `(x, 0)` and the height `h`. */
const digitPath = (char: string, x: number, h: number): string => {
  const w = DIGIT.w * h;
  const t = DIGIT.t * h;
  const g = t * 0.18;
  const mid = h / 2;
  const left = x + t / 2;
  const right = x + w - t / 2;
  const parts: Record<string, string> = {
    a: segmentPath(true, t / 2, left + g, right - g, t),
    g: segmentPath(true, mid, left + g, right - g, t),
    d: segmentPath(true, h - t / 2, left + g, right - g, t),
    f: segmentPath(false, left, t / 2 + g, mid - g, t),
    b: segmentPath(false, right, t / 2 + g, mid - g, t),
    e: segmentPath(false, left, mid + g, h - t / 2 - g, t),
    c: segmentPath(false, right, mid + g, h - t / 2 - g, t),
  };
  return [...(segmentsOf[char] ?? '')].map((segment) => parts[segment]).join(' ');
};

/** The width of `text` (digits, `-`, spaces and one `:`) in seven-segment digits of height `h`. */
const segmentWidth = (text: string, h: number): number =>
  [...text].reduce((sum, char) => sum + (char === ':' ? DIGIT.t * 3 * h : DIGIT.w * h) + DIGIT.space * h, -DIGIT.space * h);

/** `text` in seven-segment digits of height `h`, in `color`. */
const segmentDigits = (text: string, h: number, color: string): SvgElement => {
  const width = Math.ceil(segmentWidth(text, h));
  const paths: string[] = [];
  const dots: SvgElement[] = [];
  let x = 0;
  for (const char of text) {
    if (char === ':') {
      const t = DIGIT.t * h;
      for (const y of [h * 0.3, h * 0.7]) dots.push(svg('rect', { x: Math.round(x + t), y: Math.round(y - t / 2), width: Math.round(t), height: Math.round(t), fill: color }));
      x += DIGIT.t * 3 * h + DIGIT.space * h;
      continue;
    }
    paths.push(digitPath(char, x, h));
    x += (DIGIT.w + DIGIT.space) * h;
  }
  return svg('svg', { width, height: Math.ceil(h), viewBox: `0 0 ${width} ${Math.ceil(h)}` }, svg('path', { d: paths.join(' '), fill: color }), ...dots);
};

const digital = (props: LayoutProps): Child[] => {
  const { time, synced, config, frame, theme, ctx, badge } = props;
  const parts = synced ? fmt.clockParts(ctx, time, { hourCycle: hourCycles[config.hourCycle] }) : null;
  // 24-hour form with a leading zero ("09:05"); 12-hour form with a blank ("9:05").
  const hour = parts === null ? '--' : parts.dayPeriod === null ? String(parts.hour).padStart(2, '0') : String(parts.hour).padStart(2, ' ');
  const text = `${hour}:${parts === null ? '--' : String(parts.minute).padStart(2, '0')}`;
  const small = Math.max(12, Math.round(16 * frame.chrome));
  const period = parts?.dayPeriod ?? null;
  const periodWidth = period === null ? 0 : Math.ceil([...period].length * small * charWidthEm) + Math.round(small / 2);
  const room = frame.content.h - (badge !== null ? badgeHeight : 0);
  const digitsFor = (height: number): number => Math.max(12, Math.floor(Math.min(height * 0.9, (frame.content.w - periodWidth) / segmentWidth(text, 1))));
  // In a small tile the date goes first, so the digits stay readable.
  const withDate = digitsFor(room - small * lineHeight * 1.5);
  const showDate = config.showDate && synced && withDate >= small * 1.5;
  const h = showDate ? withDate : digitsFor(room);
  return [
    centered(
      el(
        'div',
        { display: 'flex', flexDirection: 'row', alignItems: 'flex-end' },
        segmentDigits(text, h, theme.colors.fg),
        period === null ? null : el('div', { display: 'flex', marginLeft: Math.round(small / 2), fontSize: small, lineHeight: 1, fontFamily: theme.fonts.display, color: theme.colors.fg }, period),
      ),
      showDate ? el('div', { display: 'flex', marginTop: Math.round(small / 2) }, dateLine(props, small)) : null,
    ),
    badge,
  ].filter((c) => c !== null);
};

/** A clock face of diameter `d` with 12 marks and, when `parts` is given, the hour and the minute hands. */
const clockFace = (d: number, theme: Theme, parts: { hour24: number; minute: number } | null): SvgElement => {
  const c = d / 2;
  const r = c - 2;
  const round = (n: number): number => Math.round(n * 10) / 10;
  const at = (angle: number, radius: number): string => `${round(c + radius * Math.sin(angle))} ${round(c - radius * Math.cos(angle))}`;
  const marks = (step: number, from: number): string =>
    Array.from({ length: 12 }, (_, k) => k)
      .filter((k) => (step === 3 ? k % 3 === 0 : k % 3 !== 0))
      .map((k) => `M ${at((k * Math.PI) / 6, r * from)} L ${at((k * Math.PI) / 6, r * 0.92)}`)
      .join(' ');
  const hand = (angle: number, length: number): string => `M ${at(angle + Math.PI, r * 0.12)} L ${at(angle, length)}`;
  const children: SvgElement[] = [
    svg('circle', { cx: c, cy: c, r, fill: theme.colors.bg, stroke: theme.colors.fg, strokeWidth: Math.max(2, Math.round(d / 60)) }),
    svg('path', { d: marks(3, 0.74), fill: 'none', stroke: theme.colors.fg, strokeWidth: Math.max(3, Math.round(d / 30)) }),
    svg('path', { d: marks(1, 0.82), fill: 'none', stroke: theme.colors.muted, strokeWidth: Math.max(2, Math.round(d / 70)) }),
  ];
  if (parts !== null) {
    const minuteAngle = (parts.minute / 60) * 2 * Math.PI;
    const hourAngle = (((parts.hour24 % 12) + parts.minute / 60) / 12) * 2 * Math.PI;
    children.push(
      svg('path', { d: hand(hourAngle, r * 0.52), fill: 'none', stroke: theme.colors.fg, strokeWidth: Math.max(3, Math.round(d / 22)) }),
      svg('path', { d: hand(minuteAngle, r * 0.8), fill: 'none', stroke: theme.colors.fg, strokeWidth: Math.max(2, Math.round(d / 36)) }),
      svg('circle', { cx: c, cy: c, r: Math.max(3, Math.round(d / 24)), fill: theme.colors.fg }),
    );
  }
  return svg('svg', { width: d, height: d, viewBox: `0 0 ${d} ${d}` }, ...children);
};

const analog = (props: LayoutProps): Child[] => {
  const { time, synced, config, frame, theme, ctx, badge } = props;
  const parts = synced ? fmt.clockParts(ctx, time) : null;
  const height = frame.content.h - (badge !== null ? badgeHeight : 0);
  const d = Math.max(24, Math.floor(Math.min(height, frame.content.w)));
  const side = frame.content.w - d - Math.round(frame.label);
  const showSide = config.showDate && synced && side >= 72;
  const big = Math.min(Math.round(d * 0.42), fitText('00', side, d * 0.5));
  const face = el('div', { display: 'flex', flexShrink: 0 }, clockFace(d, theme, parts));
  // The long name only when it fits the column beside the face, else the short name ("Dec", "Wed").
  const fits = (text: string) => [...text].length * charWidthEm * frame.label <= side;
  const monthText = fits(fmt.month(ctx, time)) ? fmt.month(ctx, time) : fmt.month(ctx, time, 'short');
  const weekdayText = fits(fmt.weekday(ctx, time)) ? fmt.weekday(ctx, time) : fmt.weekday(ctx, time, 'short');
  return [
    showSide
      ? el(
          'div',
          { display: 'flex', flexDirection: 'row', alignItems: 'center', flexGrow: 1, minHeight: 0 },
          face,
          el(
            'div',
            { display: 'flex', flexDirection: 'column', justifyContent: 'center', marginLeft: Math.round(frame.label), minWidth: 0, flexGrow: 1 },
            el('div', { display: 'flex', fontSize: frame.label, lineHeight, fontFamily: theme.fonts.display, color: theme.colors.accent, ...ellipsis }, weekdayText),
            el('div', { display: 'flex', fontSize: big, lineHeight: 1.05, fontFamily: theme.fonts.display, color: theme.colors.fg }, String(fmt.dayOfMonth(ctx, time))),
            el('div', { display: 'flex', fontSize: frame.label, lineHeight, color: theme.colors.muted, ...ellipsis }, monthText),
          ),
        )
      : centered(face),
    badge,
  ].filter((c) => c !== null);
};

const calendar = (props: LayoutProps): Child[] => {
  const { time, synced, frame, theme, ctx, badge } = props;
  const small = Math.max(12, Math.round(16 * frame.scale));
  const label = Math.max(12, Math.round(18 * frame.scale));
  const dayText = synced ? String(fmt.dayOfMonth(ctx, time)) : '--';
  const room = frame.content.h - (badge !== null ? badgeHeight : 0);
  const sizeWith = (lines: number): number => Math.min(fitText(dayText, frame.content.w, room - lines * lineHeight), Math.round(room * 0.62));
  // A small tile leaves out the month, then the time, then the weekday, before the day gets small.
  const full = sizeWith(label + small * 2);
  const noMonth = sizeWith(label + small);
  const noTime = sizeWith(label);
  const showMonth = synced && full >= small * 1.5;
  const showTime = showMonth || noMonth >= small * 1.5;
  const showWeekday = showTime || noTime >= small * 1.5;
  const size = showMonth ? full : showTime ? noMonth : showWeekday ? noTime : sizeWith(0);
  // The time is the second line when the month is left out (a short tile reads the time first).
  const timeLine = el('div', { display: 'flex', fontSize: small, lineHeight, color: theme.colors.muted, whiteSpace: 'nowrap' }, timeTextOf(props));
  return [
    showWeekday
      ? el('div', { display: 'flex', fontSize: label, lineHeight, fontFamily: theme.fonts.display, color: theme.colors.accent, ...ellipsis }, synced ? fmt.weekday(ctx, time) : UNSYNCED_TIME_TEXT)
      : null,
    el('div', { display: 'flex', fontSize: size, lineHeight: 1.05, fontFamily: theme.fonts.display, color: theme.colors.fg, whiteSpace: 'nowrap' }, dayText),
    showMonth ? el('div', { display: 'flex', fontSize: small, lineHeight, color: theme.colors.fg, ...ellipsis }, fmt.month(ctx, time)) : null,
    el('div', { display: 'flex', flexGrow: 1 }),
    showTime ? timeLine : null,
    badge,
  ].filter((c) => c !== null);
};

const styleRenderers: Record<StyleName, (props: LayoutProps) => Child[]> = { classic, digital, analog, calendar, minimal };

export default defineWidget({
  id: 'clock',
  version: 1,
  name: { es: 'Reloj', en: 'Clock' },
  data: { main: slot(timeClock) },
  config,
  size: { min: { w: 100, h: 60 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  // 3 min [PROPOSED, ADR-0018]: the scheduler requests the key each 60 s on the HAT (E)
  // (max(60 s, 180 s − 210 s)) and each 150 s with the file profile (180 s − 30 s). A value is
  // stale only after some failed requests, so a stale badge does not cost an extra refresh.
  freshness: { maxAgeMs: 3 * 60_000 },
  render: ({ data, config, size, theme: profileTheme, ctx }) => {
    const frame = tileFrame({ frame: config.frame, size, theme: profileTheme });
    const theme = frame.theme;
    const props: LayoutProps = {
      time: data.main.value.time,
      synced: ctx.now !== null,
      config,
      frame,
      theme,
      ctx,
      badge: StaleBadge({ state: data.main, theme, ctx, width: frame.content.w }),
    };
    const card = el('div', frame.style, frame.rule === null ? null : el('div', frame.rule), ...styleRenderers[config.style](props));
    return frame.outer === null ? card : el('div', frame.outer, card);
  },
});
