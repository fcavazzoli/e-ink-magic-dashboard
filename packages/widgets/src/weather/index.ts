import { weatherCurrent } from '@magicdashboard/capabilities';
import { PrecipitationChart, StaleBadge, defineWidget, fmt, frameConfig, slot, tileFrame, z, type Size, type TileFrame } from '@magicdashboard/sdk/widget';
import type { Ctx, Theme } from '@magicdashboard/types';
import { el, svg, type BoxElement, type Child } from './element.js';
import { conditionIcon } from './icon.js';

// `weather` widget: the weather at one place (card 2.9, ADR-0011). Three layouts [PROPOSED,
// ADR-0024], each a function of the same props (P-0001):
// - `current` (the default, ADR-0022, ADR-0023 "Panel tiles"): an optional label (the name of the
//   place) on top; the condition icon on the left; on the right the temperature in the display
//   font, the condition as text and the high and the low of today (if the data has them).
// - `forecast`: the current weather on top and, below a line, one column for each of the next
//   days (at most 3): the short weekday, the icon, the high and the low.
// - `days`: one row for today and one for each next day: the weekday, the icon, the low, a bar
//   from the low to the high on the scale of all the rows, and the high.
// - `overview` [PROPOSED, ADR-0027]: the current weather on top, then the chance of rain of the
//   next 24 hours (`PrecipitationChart` of the SDK, from the `hours` of the data), then the next
//   3 days. A tile that is too low leaves out the days, then the rain.
// A layout that needs `days` (or does not fit) falls back to `current`; `overview` without
// `hours` falls back to `forecast`. The border comes from
// `frame`. `StaleBadge` when the data is stale. Temperatures are rounded to whole degrees. The
// widget does not know the provider, so it shows no vendor name.

type Language = 'es' | 'en';
type Weather = z.output<typeof weatherCurrent.data>;
type Condition = Weather['condition'];

const texts = {
  es: {
    name: 'Clima',
    high: 'Máx',
    low: 'Mín',
    today: 'Hoy',
    rainLong: (chance: number) => `Lluvia, próximas 24 h · hasta ${chance}%`,
    rainShort: (chance: number) => `Lluvia · ${chance}%`,
    conditions: {
      clear: 'Despejado',
      'partly-cloudy': 'Parcialmente nublado',
      cloudy: 'Nublado',
      fog: 'Niebla',
      drizzle: 'Llovizna',
      rain: 'Lluvia',
      snow: 'Nieve',
      showers: 'Chaparrones',
      thunderstorm: 'Tormenta',
    },
  },
  en: {
    name: 'Weather',
    high: 'H',
    low: 'L',
    today: 'Today',
    rainLong: (chance: number) => `Rain, next 24 h · up to ${chance}%`,
    rainShort: (chance: number) => `Rain · ${chance}%`,
    conditions: {
      clear: 'Clear',
      'partly-cloudy': 'Partly cloudy',
      cloudy: 'Cloudy',
      fog: 'Fog',
      drizzle: 'Drizzle',
      rain: 'Rain',
      snow: 'Snow',
      showers: 'Showers',
      thunderstorm: 'Thunderstorm',
    },
  },
} as const satisfies Record<
  Language,
  { name: string; high: string; low: string; today: string; rainLong: (chance: number) => string; rainShort: (chance: number) => string; conditions: Record<Condition, string> }
>;
type Texts = (typeof texts)[Language];

/** Spanish for an `es` locale, English for any other locale (the rule of the SDK texts, ADR-0018). */
const languageOf = (ctx: Ctx): Language => (ctx.locale.toLowerCase().split('-')[0] === 'es' ? 'es' : 'en');

/** A temperature in whole degrees with the degree sign. `-0.4` gives "0°", not "-0°". */
const degrees = (value: number): string => `${Math.round(value) || 0}°`;

/** Average advance of a character of Inter Bold, in em, with a margin (digits are ~0.6 em). */
const charWidthEm = 0.66;
const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;

const layouts = ['current', 'forecast', 'days', 'overview'] as const;
type LayoutName = (typeof layouts)[number];

const config = z.object({
  label: z.string().max(40).default('').meta({ title: 'Place name', description: 'On top of the tile. Empty: no name.' }),
  layout: z
    .enum(layouts)
    .default('current')
    .meta({
      picker: 'preview',
      title: 'Layout',
      description: 'Current: the weather now. Forecast: now and the next 3 days. Days: one row for each day. Overview: now, the chance of rain of the next 24 hours and the next 3 days.',
    }),
  frame: frameConfig,
});
type Config = z.output<typeof config>;

type LayoutProps = { weather: Weather; config: Config; frame: TileFrame; theme: Theme; ctx: Ctx; t: Texts; label: string; badge: Child | null };

const ellipsis = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;

/** The label line (the name of the place), or `null` with no label. */
const labelLine = ({ label, frame, theme }: LayoutProps): BoxElement | null =>
  label === ''
    ? null
    : el(
        'div',
        { display: 'flex', flexShrink: 0, fontSize: frame.label, lineHeight, whiteSpace: 'nowrap', overflow: 'hidden', color: theme.colors.fg },
        el('span', { ...ellipsis, fontFamily: theme.fonts.display }, label),
      );

/** The big temperature text: the degrees and the unit letter. */
const bigTextOf = (weather: Weather): string => `${degrees(weather.temperature)}${weather.units === 'imperial' ? 'F' : 'C'}`;

/**
 * The current weather in a box of `box`: the icon on the left; the temperature, the condition and
 * the high and the low of today on the right. `small` is the size of the small texts.
 */
const currentBlock = ({ weather, frame, theme, t }: LayoutProps, box: Size, small: number, gap: number, iconLimit = 0.4): BoxElement => {
  const bigText = bigTextOf(weather);
  const { today } = weather;
  const condition = t.conditions[weather.condition];
  // A text never gets cut: each line is measured (with the wide estimate of `charWidthEm`) before it is drawn.
  const fits = (text: string, w: number): boolean => [...text].length * charWidthEm * small <= w;
  const rangeLong = today === undefined ? '' : `${t.high} ${degrees(today.high)}  ${t.low} ${degrees(today.low)}`;
  const rangeShort = today === undefined ? '' : `▲${degrees(today.high)} ▼${degrees(today.low)}`;
  const line = { display: 'flex', fontSize: small, lineHeight, whiteSpace: 'nowrap', overflow: 'hidden' } as const;
  /** The line of the high and the low for a width: the words when they fit, else the short form, else nothing. */
  const rangeLine = (w: number): BoxElement | null => {
    if (today === undefined) return null;
    if (fits(rangeLong, w))
      return el(
        'div',
        { ...line, color: theme.colors.muted },
        el('span', {}, `${t.high} ${degrees(today.high)}`),
        el('span', { marginLeft: Math.round(small / 2) }, `${t.low} ${degrees(today.low)}`),
      );
    return fits(rangeShort, w) ? el('div', { ...line, color: theme.colors.muted }, rangeShort) : null;
  };
  const bigOf = (w: number, h: number, lines: number): number =>
    Math.max(8, Math.floor(Math.min((h - small * lineHeight * lines) / lineHeight, w / (Math.max(1, [...bigText].length) * charWidthEm), 96 * frame.scale)));
  const iconBox = (size: number, marginRight: number): BoxElement =>
    el('div', { display: 'flex', flexShrink: 0, width: size, height: size, marginRight }, conditionIcon(weather.condition, weather.isDay, size, theme));
  const bigLine = (size: number): BoxElement =>
    el('div', { display: 'flex', fontFamily: theme.fonts.display, fontSize: size, lineHeight, color: theme.colors.fg, whiteSpace: 'nowrap' }, bigText);

  const icon = Math.max(16, Math.floor(Math.min(box.h, box.w * iconLimit)));
  const right = box.w - icon - gap;
  if (!fits(condition, right)) {
    // The condition does not fit beside the icon: it goes under the icon and the temperature, on
    // the full width, in one or two lines (words never break), when the box has the height for it.
    const words = condition.split(' ');
    const conditionLines = fits(condition, box.w) ? 1 : words.every((word) => fits(word, box.w)) ? 2 : 0;
    const range = rangeLine(box.w);
    const lines = conditionLines + (range === null ? 0 : 1);
    const top = box.h - small * lineHeight * lines;
    const topIcon = Math.max(16, Math.floor(Math.min(top, box.w * iconLimit)));
    const big = bigOf(box.w - topIcon - gap, top, 0);
    if (conditionLines > 0 && big >= small * 1.5) {
      return el(
        'div',
        { display: 'flex', flexDirection: 'column', justifyContent: 'center', flexGrow: 1, minHeight: 0, minWidth: 0, overflow: 'hidden' },
        el('div', { display: 'flex', flexDirection: 'row', alignItems: 'center', flexShrink: 0 }, iconBox(topIcon, gap), bigLine(big)),
        el('div', { display: 'flex', flexShrink: 0, fontSize: small, lineHeight, color: theme.colors.fg, maxHeight: small * lineHeight * conditionLines, overflow: 'hidden' }, condition),
        range,
      );
    }
  }
  // Beside the icon: the temperature, the condition (when it fits) and the high and the low.
  // A low box keeps the temperature readable: it leaves out the condition (the icon shows it), then the high and the low.
  const readable = (lines: number): boolean => (box.h - small * lineHeight * lines) / lineHeight >= small * 1.5;
  let showCondition = fits(condition, right);
  let range = rangeLine(right);
  const linesOf = () => (showCondition ? 1 : 0) + (range === null ? 0 : 1);
  if (!readable(linesOf())) showCondition = false;
  if (!readable(linesOf())) range = null;
  const big = bigOf(right, box.h, linesOf());
  return el(
    'div',
    { display: 'flex', flexDirection: 'row', alignItems: 'center', flexGrow: 1, minHeight: 0 },
    iconBox(icon, gap),
    el(
      'div',
      { display: 'flex', flexDirection: 'column', justifyContent: 'center', flexGrow: 1, minWidth: 0, overflow: 'hidden' },
      bigLine(big),
      showCondition ? el('div', { ...line, color: theme.colors.fg }, el('span', ellipsis, condition)) : null,
      range,
    ),
  );
};

const current = (props: LayoutProps): Child[] => {
  const { frame, label, badge } = props;
  const small = Math.max(12, Math.round(16 * frame.scale));
  const gap = Math.max(8, Math.round(16 * frame.chrome));
  const body = frame.content.h - (label !== '' ? frame.label * lineHeight : 0) - (badge !== null ? badgeHeight : 0);
  return [labelLine(props), currentBlock(props, { w: frame.content.w, h: body }, small, gap), badge].filter((c) => c !== null);
};

const forecast = (props: LayoutProps): Child[] => {
  const { weather, frame, label, badge } = props;
  const days = (weather.days ?? []).slice(0, 3);
  const top = frame.content.h - (label !== '' ? frame.label * lineHeight : 0) - (badge !== null ? badgeHeight : 0);
  const rule = 1;
  const gap = Math.max(6, Math.round(12 * frame.chrome));
  if (days.length === 0 || frame.content.w < 200) return current(props);
  // The text size of the chrome first; in a small tile a smaller text (down to 12 px) keeps the days.
  for (let small = Math.max(12, Math.round(15 * frame.chrome)); small >= 12; small -= 1) {
    const layout = forecastAt(props, days, small, top, rule, gap);
    if (layout !== null) return layout;
  }
  return current(props);
};

type Day = NonNullable<Weather['days']>[number];

/** One column of a next day: the short weekday, the icon and the high and the low, in `height` px. */
const dayColumn = ({ theme, ctx }: LayoutProps, day: Day, height: number, small: number): BoxElement => {
  const icon = Math.max(16, Math.floor(height - small * lineHeight * 2 - 4));
  return el(
    'div',
    { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexGrow: 1, flexBasis: 0, minWidth: 0 },
    el('div', { display: 'flex', flexShrink: 0, fontSize: small, lineHeight, color: theme.colors.muted, whiteSpace: 'nowrap' }, fmt.weekdayOfDate(ctx, day.date)),
    el('div', { display: 'flex', flexShrink: 0, width: icon, height: icon }, conditionIcon(day.condition, true, icon, theme)),
    el(
      'div',
      { display: 'flex', flexShrink: 0, fontSize: small, lineHeight, whiteSpace: 'nowrap' },
      el('span', { color: theme.colors.fg, fontFamily: theme.fonts.display }, degrees(day.high)),
      el('span', { color: theme.colors.muted, marginLeft: Math.round(small / 3) }, degrees(day.low)),
    ),
  );
};

/** The forecast with the text size `small`, or null when the weather now and the days do not both fit. */
const forecastAt = (props: LayoutProps, days: Day[], small: number, top: number, rule: number, gap: number): Child[] | null => {
  const { frame, theme, badge } = props;
  // A day needs a weekday, an icon of at least 16 px and a line of temperatures.
  const minDay = Math.ceil(small * lineHeight * 2 + 16 + 4);
  const fullDay = Math.round(small * lineHeight * 2 + Math.max(20, small * 2));
  // The weather now needs at least its temperature in 1.5 × `small`; the condition and the range show when they fit.
  const minNow = Math.ceil(small * 1.5 * lineHeight);
  const column = (day: Day, height: number): BoxElement => dayColumn(props, day, height, small);
  // The temperatures of a day: "28° 19°" in `small`, as wide as 8 characters.
  const dayWidth = 8 * charWidthEm * small;

  // Side by side, for a wide and low tile: the weather now on the left, a rule, the days on the right.
  const left = Math.round(frame.content.w * 0.42);
  const right = frame.content.w - left - gap * 2 - rule;
  const sideFits = top >= minDay && right >= days.length * dayWidth;

  // Stacked: the weather now on top, a rule, then the days. The days get their full height when there is room.
  // When the days get only small icons and the tile is wide enough, side by side is better.
  const room = top - rule - gap;
  const dayHeight = Math.min(room - minNow, Math.max(minDay, Math.min(fullDay, Math.round(room * 0.5))));
  const smallIcons = dayHeight - small * lineHeight * 2 - 4 < 24;
  if (room - minDay >= minNow && frame.content.w >= days.length * dayWidth && !(smallIcons && sideFits)) {
    return [
      labelLine(props),
      currentBlock(props, { w: frame.content.w, h: room - dayHeight }, small, gap, 0.3),
      el('div', { display: 'flex', flexShrink: 0, height: rule, marginTop: Math.round(gap / 2), marginBottom: Math.round(gap / 2), backgroundColor: theme.colors.muted }),
      el('div', { display: 'flex', flexDirection: 'row', flexShrink: 0, height: dayHeight }, ...days.map((day) => column(day, dayHeight))),
      badge,
    ].filter((c) => c !== null);
  }

  if (sideFits) {
    const sideDay = Math.min(top, fullDay + small * lineHeight);
    return [
      labelLine(props),
      el(
        'div',
        { display: 'flex', flexDirection: 'row', alignItems: 'center', flexGrow: 1, minHeight: 0 },
        el('div', { display: 'flex', width: left, height: top, flexShrink: 0 }, currentBlock(props, { w: left, h: top }, small, gap, 0.35)),
        el('div', { display: 'flex', flexShrink: 0, width: rule, height: Math.round(top * 0.8), marginLeft: gap, marginRight: gap, backgroundColor: theme.colors.muted }),
        el('div', { display: 'flex', flexDirection: 'row', flexGrow: 1, height: sideDay }, ...days.map((day) => column(day, sideDay))),
      ),
      badge,
    ].filter((c) => c !== null);
  }
  return null;
};

/** A bar of `w` px for one day: a thin line for the range of all the rows, and a thick line from the low to the high of the day. */
const rangeBar = (theme: Theme, w: number, h: number, scale: { low: number; high: number }, day: { low: number; high: number }): Child => {
  const span = scale.high - scale.low || 1;
  const xOf = (value: number): number => Math.round(((value - scale.low) / span) * (w - h) + h / 2);
  const y = Math.round(h / 2);
  return svg(
    'svg',
    { width: w, height: h, viewBox: `0 0 ${w} ${h}` },
    svg('rect', { x: 0, y: y - 1, width: w, height: 2, fill: theme.colors.muted }),
    svg('rect', { x: xOf(day.low) - Math.round(h / 2), y: 0, width: Math.max(h, xOf(day.high) - xOf(day.low) + h), height: h, fill: theme.colors.accent }),
  );
};

const daysLayout = (props: LayoutProps): Child[] => {
  const { weather, frame, theme, ctx, t, label, badge } = props;
  const rows = [
    ...(weather.today === undefined ? [] : [{ name: t.today, condition: weather.condition, isDay: weather.isDay, high: weather.today.high, low: weather.today.low }]),
    ...(weather.days ?? []).map((day) => ({ name: fmt.weekdayOfDate(ctx, day.date), condition: day.condition, isDay: true, high: day.high, low: day.low })),
  ];
  const space = frame.content.h - (label !== '' ? frame.label * lineHeight : 0) - (badge !== null ? badgeHeight : 0);
  const fit = Math.min(rows.length, Math.floor(space / 18));
  if (rows.length < 2 || fit < 2 || frame.content.w < 150) return current(props);
  const shown = rows.slice(0, fit);
  const rowHeight = Math.floor(space / shown.length);
  const small = Math.max(12, Math.min(Math.round(rowHeight * 0.5), Math.round(20 * frame.scale)));
  const icon = Math.max(12, Math.min(rowHeight - 4, Math.round(small * 1.5)));
  const nameWidth = Math.round(small * 3.4);
  const tempWidth = Math.round(small * 2.2);
  const barWidth = Math.max(24, frame.content.w - nameWidth - icon - 2 * tempWidth - 3 * Math.round(small / 2));
  const scale = { low: Math.min(...shown.map((r) => r.low)), high: Math.max(...shown.map((r) => r.high)) };
  const bar = Math.max(4, Math.round(small / 3));
  const row = (r: (typeof shown)[number]): BoxElement =>
    el(
      'div',
      { display: 'flex', flexDirection: 'row', alignItems: 'center', flexShrink: 0, height: rowHeight, fontSize: small, lineHeight, whiteSpace: 'nowrap' },
      el('div', { display: 'flex', width: nameWidth, flexShrink: 0, color: theme.colors.fg, fontFamily: theme.fonts.display, overflow: 'hidden' }, r.name),
      el('div', { display: 'flex', width: icon, height: icon, flexShrink: 0 }, conditionIcon(r.condition, r.isDay, icon, theme)),
      el('div', { display: 'flex', width: tempWidth, flexShrink: 0, justifyContent: 'flex-end', color: theme.colors.muted }, degrees(r.low)),
      el('div', { display: 'flex', flexShrink: 0, marginLeft: Math.round(small / 2), marginRight: Math.round(small / 2) }, rangeBar(theme, barWidth, bar, scale, r)),
      el('div', { display: 'flex', width: tempWidth, flexShrink: 0, color: theme.colors.fg, fontFamily: theme.fonts.display }, degrees(r.high)),
    );
  return [labelLine(props), el('div', { display: 'flex', flexDirection: 'column', flexGrow: 1 }, ...shown.map(row)), badge].filter((c) => c !== null);
};

type Hour = NonNullable<Weather['hours']>[number];

/** The hours from the current hour of the device (the hour that contains `ctx.now`), at most 24. */
const nextHours = (hours: readonly Hour[], ctx: Ctx): Hour[] => {
  // ISO 8601 UTC texts sort as their times: the hour of `now` is its first 13 characters ("2026-12-04T12").
  const hourOfNow = ctx.now?.toISOString().slice(0, 13);
  const from = hourOfNow === undefined ? 0 : hours.findIndex((hour) => hour.time.slice(0, 13) >= hourOfNow);
  return from < 0 ? [] : hours.slice(from, from + 24);
};

/**
 * The overview: the weather now, the chance of rain of the next 24 hours and the next 3 days,
 * stacked. A tile that is too low leaves out the days, then the rain (the `forecast` layout).
 */
const overview = (props: LayoutProps): Child[] => {
  const { weather, frame, theme, ctx, t, label, badge } = props;
  const hours = nextHours(weather.hours ?? [], ctx);
  if (hours.length === 0 || frame.content.w < 200) return forecast(props);
  const days = (weather.days ?? []).slice(0, 3);
  const small = Math.max(12, Math.round(15 * frame.chrome));
  const gap = Math.max(6, Math.round(12 * frame.chrome));
  const top = frame.content.h - (label !== '' ? frame.label * lineHeight : 0) - (badge !== null ? badgeHeight : 0);
  const minNow = Math.ceil(small * 1.5 * lineHeight) + 8;
  const highest = Math.round(Math.max(0, ...hours.map((hour) => hour.precipitationProbability ?? ((hour.precipitation ?? 0) > 0 ? 100 : 0))));
  const rainText = [t.rainLong(highest), t.rainShort(highest)].find((text) => [...text].length * 0.6 * small <= frame.content.w) ?? t.rainShort(highest);
  const chartOf = (room: number): number => Math.max(28, Math.min(Math.round(room * 0.3), Math.round(90 * frame.chrome)));
  const rainBlock = (height: number): Child[] => [
    el('div', { display: 'flex', flexShrink: 0, fontSize: small, lineHeight, color: theme.colors.fg, whiteSpace: 'nowrap', marginTop: Math.round(gap / 2) }, rainText),
    PrecipitationChart({ hours, width: frame.content.w, height, theme, ctx, units: weather.units }),
  ];
  const rainHeight = (chart: number): number => Math.ceil(small * lineHeight) + Math.round(gap / 2) + chart;
  const rule = (): BoxElement =>
    el('div', { display: 'flex', flexShrink: 0, height: 1, marginTop: Math.round(gap / 2), marginBottom: Math.round(gap / 2), backgroundColor: theme.colors.muted });

  // With the days: a row of the same height as in `forecast` (`fullDay`), down to its minimum.
  const fullDay = Math.round(small * lineHeight * 2 + Math.max(20, small * 2));
  const minDay = Math.ceil(small * lineHeight * 2 + 16 + 4);
  if (days.length > 0) {
    const chart = chartOf(top);
    const dayHeight = Math.max(minDay, Math.min(fullDay, Math.round(top * 0.28)));
    const now = top - rainHeight(chart) - gap - 1 - dayHeight;
    if (now >= minNow) {
      return [
        labelLine(props),
        currentBlock(props, { w: frame.content.w, h: now }, small, gap, 0.3),
        ...rainBlock(chart),
        rule(),
        el('div', { display: 'flex', flexDirection: 'row', flexShrink: 0, height: dayHeight }, ...days.map((day) => dayColumn(props, day, dayHeight, small))),
        badge,
      ].filter((c) => c !== null);
    }
  }
  // Without the days.
  const chart = chartOf(top);
  const now = top - rainHeight(chart);
  if (now >= minNow) return [labelLine(props), currentBlock(props, { w: frame.content.w, h: now }, small, gap, 0.3), ...rainBlock(chart), badge].filter((c) => c !== null);
  return forecast(props);
};

const layoutRenderers: Record<LayoutName, (props: LayoutProps) => Child[]> = { current, forecast, days: daysLayout, overview };

export default defineWidget({
  id: 'weather',
  version: 1,
  name: { es: texts.es.name, en: texts.en.name },
  data: { weather: slot(weatherCurrent) },
  config,
  size: { min: { w: 160, h: 90 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  // Open-Meteo gives current values of 15 min; RFP §6.3 proposes 15–30 min for the weather.
  freshness: { maxAgeMs: 30 * 60_000 },
  // At most one change on the panel in 10 min; then only a change of the drawn values moves pixels (ADR-0031 [PROPOSED]).
  redraw: { holdMs: 10 * 60_000 },
  render: ({ data, config, size, theme: profileTheme, ctx }) => {
    const state = data.weather;
    const frame = tileFrame({ frame: config.frame, size, theme: profileTheme });
    const theme = frame.theme;
    const props: LayoutProps = {
      weather: state.value,
      config,
      frame,
      theme,
      ctx,
      t: texts[languageOf(ctx)],
      label: config.label.trim(),
      badge: StaleBadge({ state, theme, ctx, width: frame.content.w }),
    };
    const card = el('div', frame.style, frame.rule === null ? null : el('div', frame.rule), ...layoutRenderers[config.layout](props));
    return frame.outer === null ? card : el('div', frame.outer, card);
  },
});
