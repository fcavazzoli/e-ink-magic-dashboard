import { weatherCurrent } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, slot, z, type Size } from '@magicdashboard/sdk/widget';
import type { Ctx } from '@magicdashboard/types';
import { el, type BoxElement } from './element.js';
import { conditionIcon } from './icon.js';

// `weather` widget: the current weather at one place (card 2.9, ADR-0011). Layout [PROPOSED,
// ADR-0022, ADR-0023 "Panel tiles"]: a rule in `fg` and an optional label (the name of the
// place) on top; the condition icon on the left;
// on the right the temperature in the display font, the condition as text and the high and the
// low of today (if the data has them); `StaleBadge` when the data is stale. Temperatures are
// rounded to whole degrees. The widget does not know the provider, so it shows no vendor name.

type Language = 'es' | 'en';
type Condition = z.output<typeof weatherCurrent.data>['condition'];

const texts = {
  es: {
    name: 'Clima',
    high: 'Máx',
    low: 'Mín',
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
} as const satisfies Record<Language, { name: string; high: string; low: string; conditions: Record<Condition, string> }>;

/** Spanish for an `es` locale, English for any other locale (the rule of the SDK texts, ADR-0018). */
const languageOf = (ctx: Ctx): Language => (ctx.locale.toLowerCase().split('-')[0] === 'es' ? 'es' : 'en');

/** A temperature in whole degrees with the degree sign. `-0.4` gives "0°", not "-0°". */
const degrees = (value: number): string => `${Math.round(value) || 0}°`;

/** Average advance of a character of Inter Bold, in em, with a margin (digits are ~0.6 em). */
const charWidthEm = 0.66;
const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;
/** The rule on top of the tile: 2 px of `fg`, sharp on the panel (no dithering). */
const ruleHeight = 2;

type Layout = { padding: number; label: number; small: number; big: number; icon: number; gap: number; ruleGap: number };

/**
 * The sizes for a tile: `small` (label, condition, high and low) scales with the tile, from 12 px
 * at the minimum size. The icon is a square of the height that is left, at most 40 % of the width.
 * The temperature takes the height that is left on the right, and its text fits in the width.
 */
const layoutOf = (size: Size, bigText: string, rows: { label: boolean; today: boolean; badge: boolean }): Layout => {
  const scale = Math.min(size.w / 320, size.h / 160);
  // The chrome (ADR-0023): at most its size at the default tile, so tiles of one row line up.
  const chrome = Math.min(1, scale);
  const padding = Math.max(8, Math.round(16 * chrome));
  const label = Math.max(12, Math.round(16 * chrome));
  const ruleGap = Math.max(4, Math.round(label / 2));
  const small = Math.max(12, Math.round(16 * scale));
  const gap = padding;
  const body = size.h - 2 * padding - ruleHeight - ruleGap - (rows.label ? label * lineHeight : 0) - (rows.badge ? badgeHeight : 0);
  const icon = Math.max(16, Math.floor(Math.min(body, (size.w - 2 * padding) * 0.4)));
  const right = size.w - 2 * padding - icon - gap;
  const byHeight = (body - small * lineHeight * (rows.today ? 2 : 1)) / lineHeight;
  const byWidth = right / (Math.max(1, [...bigText].length) * charWidthEm);
  const big = Math.max(8, Math.floor(Math.min(byHeight, byWidth, 96 * scale)));
  return { padding, label, small, big, icon, gap, ruleGap };
};

export default defineWidget({
  id: 'weather',
  version: 1,
  name: { es: texts.es.name, en: texts.en.name },
  data: { weather: slot(weatherCurrent) },
  config: z.object({
    label: z.string().max(40).default('').describe('The name of the place, on top of the tile. Empty: no label.'),
  }),
  size: { min: { w: 160, h: 90 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  // Open-Meteo gives current values of 15 min; RFP §6.3 proposes 15–30 min for the weather.
  freshness: { maxAgeMs: 30 * 60_000 },
  render: ({ data, config, size, theme, ctx }) => {
    const state = data.weather;
    const { temperature, condition, isDay, today, units } = state.value;
    const t = texts[languageOf(ctx)];
    const label = config.label.trim();
    const bigText = `${degrees(temperature)}${units === 'imperial' ? 'F' : 'C'}`;
    const badge = StaleBadge({ state, theme, ctx });
    const { padding, label: labelSize, small, big, icon, gap, ruleGap } = layoutOf(size, bigText, { label: label !== '', today: today !== undefined, badge: badge !== null });
    const line = { display: 'flex', fontSize: small, lineHeight, whiteSpace: 'nowrap', overflow: 'hidden' } as const;
    const ellipsis = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;

    const header: BoxElement | null =
      label === '' ? null : el('div', { ...line, fontSize: labelSize, color: theme.colors.fg }, el('span', { ...ellipsis, fontFamily: theme.fonts.display }, label));

    const todayLine: BoxElement | null =
      today === undefined
        ? null
        : el(
            'div',
            { ...line, color: theme.colors.muted },
            el('span', {}, `${t.high} ${degrees(today.high)}`),
            el('span', { marginLeft: Math.round(small / 2) }, `${t.low} ${degrees(today.low)}`),
          );

    const values = el(
      'div',
      { display: 'flex', flexDirection: 'column', justifyContent: 'center', flexGrow: 1, minWidth: 0, overflow: 'hidden' },
      el('div', { display: 'flex', fontFamily: theme.fonts.display, fontSize: big, lineHeight, color: theme.colors.fg, whiteSpace: 'nowrap' }, bigText),
      el('div', { ...line, color: theme.colors.fg }, el('span', ellipsis, t.conditions[condition])),
      todayLine,
    );

    return el(
      'div',
      {
        display: 'flex',
        flexDirection: 'column',
        width: size.w,
        height: size.h,
        padding,
        backgroundColor: theme.colors.bg,
        overflow: 'hidden',
      },
      el('div', { display: 'flex', flexShrink: 0, height: ruleHeight, marginBottom: ruleGap, backgroundColor: theme.colors.fg }),
      header,
      el(
        'div',
        { display: 'flex', flexDirection: 'row', alignItems: 'center', flexGrow: 1, minHeight: 0 },
        el('div', { display: 'flex', flexShrink: 0, width: icon, height: icon, marginRight: gap }, conditionIcon(condition, isDay, icon, theme)),
        values,
      ),
      badge,
    );
  },
});
