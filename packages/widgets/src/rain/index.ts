import { weatherCurrent } from '@magicdashboard/capabilities';
import { HEAVY, PrecipitationChart, StaleBadge, defineWidget, fmt, frameConfig, slot, tileFrame, z, type HourCycle } from '@magicdashboard/sdk/widget';
import type { Ctx } from '@magicdashboard/types';
import { el, type Child } from './element.js';

// `rain` widget [PROPOSED, ADR-0027]: the chance of rain of the next hours at one place, from the
// `hours` of its `weather.current` slot (the same snapshot as a `weather` tile of the same place:
// no extra request). From the top:
// - the label (the name of the place; empty: the name of the widget);
// - a summary: when the rain starts ("Rain now", "Rain from 18:00", "No rain expected"), then the
//   highest chance and the intensity of the wettest hour ("85% · Moderate, up to 3.2 mm/h");
// - `PrecipitationChart` of the SDK: one bar for each hour, the chance as the height, a heavy hour in `negative`.
// The hours start at the current hour of the device (`ctx.now`); with an unsynced clock, at the
// first hour of the data. A small tile leaves out the chart before a text gets smaller than 12 px.
// Data without `hours` (a provider that does not give them) shows "No hourly forecast".

type Language = 'es' | 'en';
type Weather = z.output<typeof weatherCurrent.data>;
type Hour = NonNullable<Weather['hours']>[number];

const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;
/** Average advance of a character in em, a little wide on purpose: a text is never cut. */
const regularWidthEm = 0.6;
const boldWidthEm = 0.66;
const minText = 12;
/** An hour with at least this chance is an hour of "likely" rain [PROPOSED, ADR-0027]. */
const LIKELY = 40;
/** Below this highest chance and with no amount, the tile says "No rain expected" [PROPOSED, ADR-0027]. */
const POSSIBLE = 20;
/** The limit of "light" rain: 2.5 mm (0.1 in) in one hour (American Meteorological Society). */
const MODERATE = { metric: 2.5, imperial: 0.1 } as const;

const texts = {
  es: {
    name: 'Lluvia',
    none: 'Sin lluvia prevista',
    low: 'Baja probabilidad de lluvia',
    now: 'Lluvia ahora',
    from: (time: string) => `Lluvia desde las ${time}`,
    noData: 'Sin pronóstico por hora',
    intensity: { light: 'Leve', moderate: 'Moderada', heavy: 'Intensa' },
    upTo: (amount: string) => `hasta ${amount}`,
  },
  en: {
    name: 'Rain',
    none: 'No rain expected',
    low: 'Low chance of rain',
    now: 'Rain now',
    from: (time: string) => `Rain from ${time}`,
    noData: 'No hourly forecast',
    intensity: { light: 'Light', moderate: 'Moderate', heavy: 'Heavy' },
    upTo: (amount: string) => `up to ${amount}`,
  },
} as const;
type Texts = (typeof texts)[Language];

/** Spanish for an `es` locale, English for any other locale (the rule of the SDK texts, ADR-0018). */
const languageOf = (ctx: Ctx): Language => (ctx.locale.toLowerCase().split('-')[0] === 'es' ? 'es' : 'en');

const hourCycles = { auto: 'auto', '12h': 'h12', '24h': 'h23' } as const satisfies Record<string, HourCycle>;

const config = z.object({
  label: z.string().max(40).default('').meta({ title: 'Place name', description: 'On top of the tile. Empty: the name of the widget.' }),
  hours: z.literal([6, 12, 24]).default(12).meta({ title: 'Hours', description: 'The number of next hours in the chart and in the summary.' }),
  hourCycle: z.enum(['auto', '12h', '24h']).default('auto').meta({ title: 'Hour format', description: 'Auto: the form of the language of the device.' }),
  frame: frameConfig,
});

/** The hours from the current hour of the device (the hour that contains `ctx.now`), at most `count`. */
const nextHours = (hours: readonly Hour[], ctx: Ctx, count: number): Hour[] => {
  // ISO 8601 UTC texts sort as their times: the hour of `now` is its first 13 characters ("2026-12-04T12").
  const hourOfNow = ctx.now?.toISOString().slice(0, 13);
  const from = hourOfNow === undefined ? 0 : hours.findIndex((hour) => hour.time.slice(0, 13) >= hourOfNow);
  return from < 0 ? [] : hours.slice(from, from + count);
};

/** An amount of precipitation in one hour with its unit ("3.2 mm/h", "0.12 in/h"). */
const amountText = (ctx: Ctx, amount: number, units: Weather['units']): string => {
  const number = fmt.number(ctx, amount, { fractionDigits: units === 'metric' ? 1 : 2 });
  // A no-break space between the number and the unit, as `fmt.price`.
  return `${number}\u00a0${units === 'metric' ? 'mm/h' : 'in/h'}`;
};

const chanceOf = (hour: Hour): number => hour.precipitationProbability ?? ((hour.precipitation ?? 0) > 0 ? 100 : 0);

/** The two lines of the summary: when the rain starts, and the highest chance with the intensity. */
const summaryOf = (hours: readonly Hour[], weather: Weather, ctx: Ctx, t: Texts, hourCycle: HourCycle): { head: string; detail: string | null } => {
  const highest = Math.max(0, ...hours.map(chanceOf));
  const wettest = Math.max(0, ...hours.map((hour) => hour.precipitation ?? 0));
  if (highest < POSSIBLE && wettest < 0.1) return { head: t.none, detail: highest === 0 ? null : `${Math.round(highest)}%` };
  const start = hours.findIndex((hour) => chanceOf(hour) >= LIKELY);
  const head = start < 0 ? t.low : start === 0 ? t.now : t.from(fmt.time(ctx, hours[start]!.time, { hourCycle }));
  const chance = `${Math.round(highest)}%`;
  if (wettest <= 0) return { head, detail: chance };
  const level = wettest >= HEAVY[weather.units] ? 'heavy' : wettest >= MODERATE[weather.units] ? 'moderate' : 'light';
  return { head, detail: `${chance} · ${t.intensity[level]}, ${t.upTo(amountText(ctx, wettest, weather.units))}` };
};

const widthOf = (text: string, em: number, size: number): number => [...text].length * em * size;

export default defineWidget({
  id: 'rain',
  version: 1,
  name: { es: texts.es.name, en: texts.en.name },
  data: { weather: slot(weatherCurrent) },
  config,
  size: { min: { w: 160, h: 80 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  // The same freshness as `weather`: Open-Meteo gives new hourly values each hour.
  freshness: { maxAgeMs: 30 * 60_000 },
  // At most one change on the panel in 10 min; then only a change of the drawn values moves pixels (ADR-0031 [PROPOSED]).
  redraw: { holdMs: 10 * 60_000 },
  render: ({ data, config, size, theme: profileTheme, ctx }) => {
    const state = data.weather;
    const frame = tileFrame({ frame: config.frame, size, theme: profileTheme });
    const theme = frame.theme;
    const t = texts[languageOf(ctx)];
    const badge = StaleBadge({ state, theme, ctx, width: frame.content.w });
    const label = config.label.trim() === '' ? t.name : config.label.trim();
    const hourCycle = hourCycles[config.hourCycle];
    const hours = nextHours(state.value.hours ?? [], ctx, config.hours);
    const summary = hours.length === 0 ? { head: t.noData, detail: null } : summaryOf(hours, state.value, ctx, t, hourCycle);

    const room = frame.content.h - (badge !== null ? badgeHeight : 0);
    // The texts: the size of the label for the head line, a little smaller for the detail line; both down to 12 px to fit the width.
    const fitWidth = (text: string, em: number, start: number): number => Math.max(minText, Math.min(start, Math.floor(frame.content.w / Math.max(1, [...text].length * em))));
    const labelSize = fitWidth(label, boldWidthEm, frame.label);
    const headSize = fitWidth(summary.head, boldWidthEm, Math.round(frame.label * 1.25));
    const detailSize = summary.detail === null ? 0 : fitWidth(summary.detail, regularWidthEm, frame.label);
    const lines = (size: number, em: number, text: string): number => (widthOf(text, em, size) <= frame.content.w ? 1 : 2);
    const headLines = lines(headSize, boldWidthEm, summary.head);
    const detailLines = summary.detail === null ? 0 : lines(detailSize, regularWidthEm, summary.detail);
    // A low tile leaves out the chart, then the detail line, then the label line, so the head line keeps its size.
    const heightOf = (withLabel: boolean, withDetail: boolean): number =>
      ((withLabel ? labelSize : 0) + headSize * headLines + (withDetail ? detailSize * detailLines : 0)) * lineHeight + 4;
    const showDetail = summary.detail !== null && heightOf(true, true) <= room;
    const showLabel = heightOf(true, showDetail) <= room;
    const chartHeight = Math.floor(room - heightOf(showLabel, showDetail));
    const showChart = hours.length > 0 && chartHeight >= 24;

    const line = (size: number, color: string, display: boolean, text: string, count: number): Child =>
      el('div', { display: 'flex', flexShrink: 0, fontSize: size, lineHeight, maxHeight: Math.ceil(size * lineHeight * count), overflow: 'hidden', color, ...(display ? { fontFamily: theme.fonts.display } : {}) }, text);
    const card = el(
      'div',
      frame.style,
      frame.rule === null ? null : el('div', frame.rule),
      showLabel ? el('div', { display: 'flex', flexShrink: 0, fontSize: labelSize, lineHeight, whiteSpace: 'nowrap', color: theme.colors.muted }, label) : null,
      line(headSize, theme.colors.fg, true, summary.head, headLines),
      showDetail && summary.detail !== null ? line(detailSize, theme.colors.fg, false, summary.detail, detailLines) : null,
      el('div', { display: 'flex', flexGrow: 1, minHeight: 4 }),
      showChart
        ? PrecipitationChart({ hours, width: frame.content.w, height: Math.min(chartHeight, Math.round(frame.content.h * 0.7)), theme, ctx, units: state.value.units, hourCycle })
        : null,
      badge,
    );
    return frame.outer === null ? card : el('div', frame.outer, card);
  },
});
