import { timeClock } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, fmt, frameConfig, slot, tileFrame, z, type TileFrame } from '@magicdashboard/sdk/widget';
import type { Ctx, Theme } from '@magicdashboard/types';
import { el, type BoxElement, type Child } from './element.js';

// `calendar` widget [PROPOSED, ADR-0027]: the dates around today, with no events. The date of
// "today" comes from the data of its `time.clock` slot (the local date of `time` in
// `ctx.timeZone`), never from `Date` or `ctx.now`. The time of the slot changes at each step, but
// the frame changes only at midnight: the coordinator does not present a frame that is equal to
// the frame on the panel (transition.ts, `lastPresented.hash`), so the panel refreshes one time
// in each day. Three views, each a function of the same props (P-0001):
// - `month` (the default): the month and the year, the names of the weekdays, and the weeks of
//   the month. Today is a filled box in `accent`.
// - `week`: the month and the year, and one column for each day of the week of today.
// - `day`: a calendar page: the weekday, the day of the month in large digits, the month and the year.
// - `icon`: a small calendar icon: a band in `negative` with the short month ("DEC") over the day
//   of the month in large digits ("8"). For the smallest tiles (60 × 60). The icon is the card of
//   the tile: it fills the box of a drawn frame (inset from the edges of the tile, also with the
//   `rule` and `none` frames), so it lines up with the framed tiles next to it.
// A view that does not fit the tile with a readable text falls back: month → week → day.
// With an unsynced clock (`ctx.now === null`) the widget shows no date (architecture §5): the
// tile shows `--`. All the date arithmetic is on whole numbers of days (no `Date`).

const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;
/** Average advance of a character in em, a little wide on purpose: a text is never cut. */
const boldWidthEm = 0.66;
const regularWidthEm = 0.6;
const minText = 12;
const UNSYNCED_TEXT = '--';

const views = ['month', 'week', 'day', 'icon'] as const;
type ViewName = (typeof views)[number];

const config = z.object({
  view: z.enum(views).default('month').meta({ picker: 'preview', title: 'View', description: 'Month: the weeks of the month. Week: the days of this week. Day: a page with today. Icon: a small calendar icon with the month and the day.' }),
  weekStart: z.enum(['monday', 'sunday']).default('monday').meta({ title: 'First day of the week', description: 'The day in the first column of the month and the week views.' }),
  frame: frameConfig,
});
type Config = z.output<typeof config>;

/** A civil date as whole numbers. `month` is 1 to 12. */
type Civil = { readonly year: number; readonly month: number; readonly day: number };

const civilOf = (localDate: string): Civil => {
  const [year, month, day] = localDate.split('-').map(Number) as [number, number, number];
  return { year, month, day };
};

const textOf = ({ year, month, day }: Civil): string =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** The number of days from 1970-01-01 to a civil date (the algorithm `days_from_civil` of H. Hinnant). */
const daysOf = ({ year, month, day }: Civil): number => {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
};

/** The civil date of a number of days from 1970-01-01 (the algorithm `civil_from_days` of H. Hinnant). */
const civilOfDays = (days: number): Civil => {
  const z0 = days + 719_468;
  const era = Math.floor(z0 / 146_097);
  const doe = z0 - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day };
};

/** The day of the week: 0 is Sunday, 6 is Saturday (1970-01-01 was a Thursday). */
const weekdayOf = (days: number): number => (((days + 4) % 7) + 7) % 7;

/** The number of days, from 1970-01-01, of the first day of the week that contains `days`. */
const weekStartOf = (days: number, weekStart: Config['weekStart']): number => days - ((weekdayOf(days) - (weekStart === 'monday' ? 1 : 0) + 7) % 7);

const widthOf = (text: string, em: number, size: number): number => [...text].length * em * size;

const ellipsis = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;

type ViewProps = { today: Civil | null; config: Config; frame: TileFrame; theme: Theme; ctx: Ctx; badge: Child | null };

/** The names of the 7 weekdays from the first day of the week, in the longest form that fits `w` px for each at `size`. */
const weekdayNames = (ctx: Ctx, weekStart: Config['weekStart'], w: number, size: number): string[] => {
  // 2026-12-06 was a Sunday.
  const first = daysOf({ year: 2026, month: 12, day: 6 }) + (weekStart === 'monday' ? 1 : 0);
  const short = Array.from({ length: 7 }, (_, k) => fmt.weekdayOfDate(ctx, textOf(civilOfDays(first + k)), 'short').replace(/\.$/, ''));
  const forms = [short, short.map((name) => [...name].slice(0, 2).join('')), short.map((name) => [...name].slice(0, 1).join(''))];
  return forms.find((names) => names.every((name) => widthOf(name, regularWidthEm, size) <= w)) ?? forms[forms.length - 1]!;
};

/** The title line: the month and the year (long form when it fits, else short, else the month alone). */
const titleLine = ({ today, ctx, theme }: ViewProps, w: number, size: number): BoxElement => {
  const date = today === null ? null : textOf(today);
  const forms =
    date === null
      ? [UNSYNCED_TEXT]
      : [fmt.monthOfDate(ctx, date, { withYear: true }), fmt.monthOfDate(ctx, date, { style: 'short', withYear: true }), fmt.monthOfDate(ctx, date, { style: 'short' })];
  const text = forms.find((form) => widthOf(form, boldWidthEm, size) <= w) ?? forms[forms.length - 1]!;
  return el('div', { display: 'flex', flexShrink: 0, fontSize: size, lineHeight, fontFamily: theme.fonts.display, color: theme.colors.fg, ...ellipsis }, text);
};

/** One day cell: the number in the center; today is a filled box in `accent` with the number in `bg`. */
const dayCell = (theme: Theme, text: string, isToday: boolean, w: number, h: number, size: number, muted: boolean): BoxElement => {
  const box = Math.min(h, Math.max(Math.round(size * 1.6), Math.min(w, Math.round(size * 2))));
  return el(
    'div',
    { display: 'flex', alignItems: 'center', justifyContent: 'center', width: w, height: h, flexShrink: 0 },
    el(
      'div',
      {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: box,
        height: box,
        fontSize: size,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        ...(isToday
          ? { backgroundColor: theme.colors.accent, color: theme.colors.bg, fontFamily: theme.fonts.display, borderRadius: Math.round(box / 6) }
          : { color: muted ? theme.colors.muted : theme.colors.fg }),
      },
      text,
    ),
  );
};

/** The space that is left for the view under the badge. */
const roomOf = ({ frame, badge }: ViewProps): number => frame.content.h - (badge !== null ? badgeHeight : 0);

/** The size of the title: the label size of the row, larger in a large tile (at most 28 px). */
const titleSizeOf = (frame: TileFrame): number => Math.max(frame.label, Math.min(28, Math.round(16 * frame.scale)));

/** The month view, or `null` when the weeks do not fit with a text of 12 px. */
const monthView = (props: ViewProps): Child[] | null => {
  const { today, config, frame, theme, ctx, badge } = props;
  if (today === null) return null;
  const first = daysOf({ ...today, day: 1 });
  const next = daysOf(today.month === 12 ? { year: today.year + 1, month: 1, day: 1 } : { year: today.year, month: today.month + 1, day: 1 });
  const start = weekStartOf(first, config.weekStart);
  const weeks = Math.ceil((next - start) / 7);
  const todayDays = daysOf(today);
  const room = roomOf(props);
  const cellW = Math.floor(frame.content.w / 7);
  const title = titleSizeOf(frame);
  // The rows share the height under the title: one row of names and one row for each week.
  const rowH = Math.floor((room - title * lineHeight - 2) / (weeks + 1));
  const size = Math.min(Math.round(rowH / 1.7), Math.round(cellW / 1.6), Math.round(title * 1.4));
  if (size < minText || widthOf('00', regularWidthEm, size) > cellW) return null;
  const names = weekdayNames(ctx, config.weekStart, cellW, Math.max(minText, Math.round(size * 0.8)));
  const nameSize = Math.max(minText, Math.round(size * 0.8));
  const row = (children: BoxElement[]): BoxElement => el('div', { display: 'flex', flexDirection: 'row', flexShrink: 0, height: rowH }, ...children);
  const header = row(
    names.map((name) =>
      el('div', { display: 'flex', alignItems: 'center', justifyContent: 'center', width: cellW, height: rowH, flexShrink: 0, fontSize: nameSize, lineHeight, color: theme.colors.muted, whiteSpace: 'nowrap' }, name),
    ),
  );
  const rows = Array.from({ length: weeks }, (_, week) =>
    row(
      Array.from({ length: 7 }, (_, k) => {
        const days = start + week * 7 + k;
        const inMonth = days >= first && days < next;
        return dayCell(theme, inMonth ? String(civilOfDays(days).day) : '', days === todayDays, cellW, rowH, size, false);
      }),
    ),
  );
  return [
    el('div', { display: 'flex', flexShrink: 0, marginBottom: 2 }, titleLine(props, frame.content.w, title)),
    el('div', { display: 'flex', flexDirection: 'column', alignItems: 'center', flexGrow: 1 }, el('div', { display: 'flex', flexDirection: 'column' }, header, ...rows)),
    badge,
  ].filter((c) => c !== null);
};

/** The week view, or `null` when the 7 days do not fit with a text of 12 px. */
const weekView = (props: ViewProps): Child[] | null => {
  const { today, config, frame, theme, ctx, badge } = props;
  if (today === null) return null;
  const todayDays = daysOf(today);
  const start = weekStartOf(todayDays, config.weekStart);
  const room = roomOf(props);
  const cellW = Math.floor(frame.content.w / 7);
  const title = titleSizeOf(frame);
  const body = room - title * lineHeight - 2;
  // A column: the name of the weekday over the number of the day.
  const size = Math.min(Math.round(body / (lineHeight + 1.8)), Math.round(cellW / 1.6), Math.round(title * 2));
  if (size < minText || widthOf('00', regularWidthEm, size) > cellW) return null;
  const nameSize = Math.max(minText, Math.round(size * 0.7));
  const names = weekdayNames(ctx, config.weekStart, cellW, nameSize);
  const cellH = Math.min(Math.round(size * 2), body - Math.ceil(nameSize * lineHeight));
  const columns = Array.from({ length: 7 }, (_, k) => {
    const days = start + k;
    const civil = civilOfDays(days);
    return el(
      'div',
      { display: 'flex', flexDirection: 'column', alignItems: 'center', width: cellW, flexShrink: 0 },
      el('div', { display: 'flex', fontSize: nameSize, lineHeight, color: days === todayDays ? theme.colors.fg : theme.colors.muted, whiteSpace: 'nowrap' }, names[k] ?? ''),
      dayCell(theme, String(civil.day), days === todayDays, cellW, cellH, size, civil.month !== today.month),
    );
  });
  return [
    el('div', { display: 'flex', flexShrink: 0, marginBottom: 2 }, titleLine(props, frame.content.w, title)),
    el('div', { display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexGrow: 1 }, ...columns),
    badge,
  ].filter((c) => c !== null);
};

/** The day view: always fits (the texts get smaller, the month and the weekday go first). */
const dayView = (props: ViewProps): Child[] => {
  const { today, frame, theme, ctx, badge } = props;
  const date = today === null ? null : textOf(today);
  const room = roomOf(props);
  const small = Math.max(minText, Math.round(16 * frame.scale));
  const dayText = today === null ? UNSYNCED_TEXT : String(today.day);
  const fit = (lines: number): number =>
    Math.max(8, Math.floor(Math.min((room - lines * lineHeight) / 1.05, frame.content.w / (Math.max(1, [...dayText].length) * boldWidthEm), room * 0.62)));
  const longOrShort = (long: string, short: string, size: number, em: number): string => (widthOf(long, em, size) <= frame.content.w ? long : short);
  const weekday = date === null ? null : longOrShort(fmt.weekdayOfDate(ctx, date, 'long'), fmt.weekdayOfDate(ctx, date, 'short'), frame.label, boldWidthEm);
  const month = date === null ? null : longOrShort(fmt.monthOfDate(ctx, date, { withYear: true }), fmt.monthOfDate(ctx, date, { style: 'short', withYear: true }), small, regularWidthEm);
  // A small tile leaves out the month, then the weekday, before the day gets small.
  const both = fit(frame.label + small);
  const one = fit(frame.label);
  const showMonth = month !== null && both >= small * 1.5;
  const showWeekday = weekday !== null && (showMonth || one >= small * 1.5);
  const size = showMonth ? both : showWeekday ? one : fit(0);
  return [
    el(
      'div',
      { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexGrow: 1, minHeight: 0 },
      showWeekday ? el('div', { display: 'flex', fontSize: frame.label, lineHeight, fontFamily: theme.fonts.display, color: theme.colors.accent, ...ellipsis }, weekday) : null,
      el('div', { display: 'flex', fontSize: size, lineHeight: 1.05, fontFamily: theme.fonts.display, color: theme.colors.fg, whiteSpace: 'nowrap' }, dayText),
      showMonth ? el('div', { display: 'flex', fontSize: small, lineHeight, color: theme.colors.muted, ...ellipsis }, month) : null,
    ),
    badge,
  ].filter((c) => c !== null);
};

/** The children of a view in the card of the tile frame (its padding, border and rule). */
const framed = ({ frame }: ViewProps, children: Child[]): BoxElement => el('div', frame.style, frame.rule === null ? null : el('div', frame.rule), ...children);

/**
 * The icon view: the icon is the card of the tile. It takes the box of the card of the frame (the
 * tile less the inset of a drawn frame), with no padding, so its edges line up with the frames of
 * the tiles next to it. A band with the short month is over
 * the day of the month, as large as the box permits.
 */
const iconView = (props: ViewProps): BoxElement => {
  const { today, frame, theme, ctx, badge } = props;
  const w = Number(frame.style.width);
  const h = Number(frame.style.height);
  const border = 2;
  const inner = { w: w - 2 * border, h: h - 2 * border };
  const band = Math.max(10, Math.round(inner.h * 0.3));
  const monthText = today === null ? UNSYNCED_TEXT : fmt.monthOfDate(ctx, textOf(today), { style: 'short' }).replace(/\.$/, '').toUpperCase();
  const dayText = today === null ? UNSYNCED_TEXT : String(today.day);
  const monthSize = Math.max(8, Math.floor(Math.min(band * 0.75, (inner.w - 4) / (Math.max(1, [...monthText].length) * boldWidthEm))));
  const body = inner.h - band - (badge !== null ? badgeHeight : 0);
  const daySize = Math.max(8, Math.floor(Math.min(body / 1.15, (inner.w - 4) / (Math.max(1, [...dayText].length) * boldWidthEm))));
  const radius = typeof frame.style.borderRadius === 'number' ? frame.style.borderRadius : Math.max(4, Math.round(Math.min(w, h) / 8));
  return el(
    'div',
    { display: 'flex', flexDirection: 'column', width: w, height: h, borderRadius: radius, overflow: 'hidden', border: `${border}px solid ${theme.colors.fg}`, boxSizing: 'border-box', backgroundColor: theme.colors.bg },
    el(
      'div',
      { display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, height: band, backgroundColor: theme.colors.negative, color: theme.colors.bg, fontFamily: theme.fonts.display, fontSize: monthSize, lineHeight: 1, whiteSpace: 'nowrap' },
      monthText,
    ),
    el(
      'div',
      { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexGrow: 1, minHeight: 0 },
      el('div', { display: 'flex', color: theme.colors.fg, fontFamily: theme.fonts.display, fontSize: daySize, lineHeight: 1, whiteSpace: 'nowrap' }, dayText),
      badge,
    ),
  );
};

/** Each view and the view that it falls back to when it does not fit. */
const viewRenderers: Record<ViewName, (props: ViewProps) => BoxElement> = {
  month: (props) => framed(props, monthView(props) ?? weekView(props) ?? dayView(props)),
  week: (props) => framed(props, weekView(props) ?? dayView(props)),
  day: (props) => framed(props, dayView(props)),
  icon: iconView,
};

export default defineWidget({
  id: 'calendar',
  version: 1,
  name: { es: 'Calendario', en: 'Calendar' },
  data: { main: slot(timeClock) },
  config,
  size: { min: { w: 60, h: 60 }, default: { w: 320, h: 240 }, max: { w: 800, h: 480 } },
  // The same freshness as `clock`: the date is stale only after some failed requests.
  freshness: { maxAgeMs: 3 * 60_000 },
  render: ({ data, config, size, theme: profileTheme, ctx }) => {
    // The icon is a card of its own: it always keeps the inset of a drawn frame (round corners,
    // or square with `outline`), so it has the white margin of the framed tiles next to it.
    const frame = tileFrame({ frame: config.view === 'icon' ? (config.frame === 'outline' ? 'outline' : 'rounded') : config.frame, size, theme: profileTheme });
    const theme = frame.theme;
    const props: ViewProps = {
      today: ctx.now === null ? null : civilOf(fmt.localDate(ctx, data.main.value.time)),
      config,
      frame,
      theme,
      ctx,
      badge: StaleBadge({ state: data.main, theme, ctx, width: frame.content.w }),
    };
    const card = viewRenderers[config.view](props);
    return frame.outer === null ? card : el('div', frame.outer, card);
  },
});
