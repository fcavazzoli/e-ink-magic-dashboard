import type { Ctx, Theme } from '@magicdashboard/types';
import { h, type WidgetElement } from './element.js';
import { fmt, type HourCycle } from './fmt.js';

// `PrecipitationChart` [PROPOSED, ADR-0027]: the chance of precipitation of the next hours as
// bars, with the hours under them. The `weather` and the `rain` widgets use it (two consumers),
// so it is in the SDK and not in one widget folder (a widget does not import another widget).
// Only boxes in theme colors (no SVG, no gradient), so the bars are sharp on the HAT (E):
// - the height of a bar is the chance (0 to 100 %); with no chance, a bar of the full height
//   when the hour has precipitation;
// - a bar is `accent`, or `negative` for a heavy hour (at least `HEAVY` of the unit system);
// - a line in `muted` is the base of the bars; an hour with a chance of 0 shows only the line.
// The labels of the hours are 12 px text, one each 1, 2, 3, 4, 6, 8 or 12 bars, the first step
// whose labels fit.

/** One hour as `weather.current` gives it. */
export type PrecipitationHour = { readonly time: string; readonly precipitationProbability?: number | undefined; readonly precipitation?: number | undefined };

/**
 * The amount of a heavy hour [PROPOSED, ADR-0027]: 7.6 mm (0.3 in) in one hour, the limit of
 * "heavy rain" in the glossary of the American Meteorological Society.
 */
export const HEAVY = { metric: 7.6, imperial: 0.3 } as const;

const LABEL_SIZE = 12;
const LABEL_HEIGHT = 15;
/** Average advance of a character of 12 px text in em, a little wide on purpose: a label is never cut. */
const labelWidthEm = 0.6;
const LABEL_STEPS = [1, 2, 3, 4, 6, 8, 12] as const;

/**
 * The short label of the hour of `iso`: "15" in the 24-hour form, "3p" in the 12-hour form (the
 * first letter of the day period of the locale).
 */
export const hourLabel = (ctx: Ctx, iso: string, hourCycle: HourCycle = 'auto'): string => {
  const parts = fmt.clockParts(ctx, iso, { hourCycle });
  if (parts.dayPeriod === null) return String(parts.hour).padStart(2, '0');
  return `${parts.hour}${parts.dayPeriod.charAt(0).toLowerCase()}`;
};

/** The share of the full height of the bar of an hour, from 0 to 1. */
const shareOf = (hour: PrecipitationHour): number => {
  if (hour.precipitationProbability !== undefined) return Math.min(100, Math.max(0, hour.precipitationProbability)) / 100;
  return (hour.precipitation ?? 0) > 0 ? 1 : 0;
};

export const PrecipitationChart = ({
  hours,
  width,
  height,
  theme,
  ctx,
  units,
  hourCycle = 'auto',
}: {
  hours: readonly PrecipitationHour[];
  width: number;
  height: number;
  theme: Theme;
  ctx: Ctx;
  units: 'metric' | 'imperial';
  hourCycle?: HourCycle;
}): WidgetElement => {
  const count = Math.max(1, hours.length);
  const slot = Math.max(2, Math.floor(width / count));
  const gap = slot >= 6 ? Math.max(1, Math.round(slot * 0.25)) : 1;
  const labels = hours.map((hour) => hourLabel(ctx, hour.time, hourCycle));
  const widest = Math.max(0, ...labels.map((label) => [...label].length)) * labelWidthEm * LABEL_SIZE + 4;
  const step = LABEL_STEPS.find((k) => k * slot >= widest) ?? null;
  const showLabels = step !== null && height >= LABEL_HEIGHT + 12;
  const barsHeight = Math.max(4, height - (showLabels ? LABEL_HEIGHT : 0) - 1);
  const bars = hours.map((hour) => {
    const barHeight = Math.round(shareOf(hour) * barsHeight);
    const heavy = (hour.precipitation ?? 0) >= HEAVY[units];
    return h(
      'div',
      { display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'flex-start', width: slot, height: barsHeight, flexShrink: 0 },
      ...(barHeight === 0 ? [] : [h('div', { display: 'flex', width: slot - gap, height: barHeight, backgroundColor: heavy ? theme.colors.negative : theme.colors.accent })]),
    );
  });
  const children: WidgetElement[] = [
    h('div', { display: 'flex', flexDirection: 'row', flexShrink: 0, height: barsHeight }, ...bars),
    h('div', { display: 'flex', flexShrink: 0, width: slot * count, height: 1, backgroundColor: theme.colors.muted }),
  ];
  if (showLabels && step !== null) {
    const spans: WidgetElement[] = [];
    for (let index = 0; index < hours.length; index += step) {
      const room = Math.min(step, hours.length - index) * slot;
      const label = labels[index] ?? '';
      // The last label stays out when the bars after it are too narrow for it.
      const text = [...label].length * labelWidthEm * LABEL_SIZE <= room ? label : '';
      spans.push(h('div', { display: 'flex', width: room, flexShrink: 0, fontSize: LABEL_SIZE, lineHeight: LABEL_HEIGHT / LABEL_SIZE, color: theme.colors.muted, whiteSpace: 'nowrap' }, text));
    }
    children.push(h('div', { display: 'flex', flexDirection: 'row', flexShrink: 0, height: LABEL_HEIGHT }, ...spans));
  }
  return h('div', { display: 'flex', flexDirection: 'column', width, height, flexShrink: 0 }, ...children);
};
