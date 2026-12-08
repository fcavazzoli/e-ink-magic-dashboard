import type { Ctx } from '@magicdashboard/types';

// Format helpers of the widgets (ADR-0011). They use `Intl` with `ctx.locale` and
// `ctx.timeZone`, never the locale or the time zone of the machine. There is no
// `relativeTime`: "N min ago" would change the frame at each refresh.

// `Intl` can write characters that are not in the font subset (ADR-0016): a narrow no-break
// space (U+202F) and a thin space (U+2009) before a unit or in a time, and a minus sign
// (U+2212) in some locales. They become a no-break space (U+00A0) and a hyphen-minus
// [PROPOSED, ADR-0018]. In right-to-left locales it also writes bidi marks (U+200E, U+200F,
// U+061C), which have no glyph: they are removed. Each formatter uses the Latin digits
// (`numberingSystem: 'latn'`), because the subset has no Arabic or Persian digits.
const toFontSubset = (text: string): string =>
  text
    .replace(/[\u202f\u2009]/g, '\u00a0')
    .replace(/\u2212/g, '-')
    .replace(/[\u200e\u200f\u061c]/g, '');
const latn = 'latn';

const parseIso = (iso: string): Date => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new RangeError(`fmt: not a valid ISO date: ${iso}`);
  return date;
};

// The ISO 4217 codes that `Intl` formats as a currency on this runtime.
let isoCurrencies: ReadonlySet<string> | undefined;
const isIsoCurrency = (code: string): boolean => {
  isoCurrencies ??= new Set(Intl.supportedValuesOf('currency'));
  return isoCurrencies.has(code.toUpperCase());
};

/**
 * A price in a currency. An ISO 4217 code (`USD`, `EUR`) uses the currency format of the
 * locale; a value below 1 (in absolute value) gets up to 8 decimals, so a low price such as
 * 0.00001234 does not become 0.00 [PROPOSED, ADR-0018]. Any other code (a ticker such as `BTC` or `USDT`, which `Intl` would format with
 * 2 decimals or reject) gives the number with up to 8 decimals, a no-break space and the code
 * [PROPOSED, ADR-0018].
 */
const price = (ctx: Ctx, n: number, currency: string): string =>
  toFontSubset(
    isIsoCurrency(currency)
      ? new Intl.NumberFormat(ctx.locale, {
          style: 'currency',
          currency,
          numberingSystem: latn,
          ...(Math.abs(n) < 1 ? { maximumFractionDigits: 8 } : {}),
        }).format(n)
      : `${new Intl.NumberFormat(ctx.locale, { maximumFractionDigits: 8, numberingSystem: latn }).format(n)}\u00a0${currency}`,
  );

/**
 * A percent value in percent units (`-1.85` → "-1.85%"), as `market.quote` gives it. Up to 2
 * decimals, and a sign also for a positive value [PROPOSED, ADR-0018].
 */
const percent = (ctx: Ctx, n: number): string =>
  toFontSubset(
    new Intl.NumberFormat(ctx.locale, { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero', numberingSystem: latn }).format(n / 100),
  );

/**
 * The hour cycle of a time [PROPOSED, ADR-0024]: `auto` is the form of the locale, `h12` the
 * 12-hour form with the day period ("09:55 PM"), `h23` the 24-hour form ("21:55").
 */
export type HourCycle = 'auto' | 'h12' | 'h23';

const hourCycleOptions = (hourCycle: HourCycle): Intl.DateTimeFormatOptions => (hourCycle === 'auto' ? {} : { hourCycle });

/** The hour and the minute of an ISO time, in `ctx.timeZone`. `hourCycle` (default `auto`) selects the 12-hour or the 24-hour form. */
const time = (ctx: Ctx, iso: string, options: { hourCycle?: HourCycle } = {}): string =>
  toFontSubset(
    new Intl.DateTimeFormat(ctx.locale, {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: ctx.timeZone,
      numberingSystem: latn,
      ...hourCycleOptions(options.hourCycle ?? 'auto'),
    }).format(parseIso(iso)),
  );

/** The parts of a time on a clock face, in `ctx.timeZone`. */
export type ClockParts = {
  /** The hour as the clock shows it: 0 to 23 in the 24-hour form, 1 to 12 in the 12-hour form. */
  readonly hour: number;
  readonly minute: number;
  /** The hour from 0 to 23, for the hands of an analog clock. */
  readonly hour24: number;
  /** The day period of the locale ("AM", "p. m.") in the 12-hour form, else `null`. */
  readonly dayPeriod: string | null;
};

/**
 * The numbers of a time for a drawn clock (digits, hands) [PROPOSED, ADR-0024], in
 * `ctx.timeZone`. With `auto`, the hour cycle is the one of the locale.
 */
const clockParts = (ctx: Ctx, iso: string, options: { hourCycle?: HourCycle } = {}): ClockParts => {
  const date = parseIso(iso);
  const partOf = (parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string | undefined => parts.find((part) => part.type === type)?.value;
  const h23 = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: 'numeric', hourCycle: 'h23', timeZone: ctx.timeZone, numberingSystem: latn }).formatToParts(date);
  const hour24 = Number(partOf(h23, 'hour')) % 24;
  const minute = Number(partOf(h23, 'minute'));
  const cycle = options.hourCycle ?? 'auto';
  const twelve =
    cycle === 'h12' ||
    (cycle === 'auto' && new Intl.DateTimeFormat(ctx.locale, { hour: 'numeric', timeZone: ctx.timeZone }).resolvedOptions().hourCycle?.startsWith('h1') === true);
  if (!twelve) return { hour: hour24, minute, hour24, dayPeriod: null };
  const local = new Intl.DateTimeFormat(ctx.locale, { hour: 'numeric', hourCycle: 'h12', timeZone: ctx.timeZone, numberingSystem: latn }).formatToParts(date);
  const dayPeriod = partOf(local, 'dayPeriod');
  return { hour: hour24 % 12 === 0 ? 12 : hour24 % 12, minute, hour24, dayPeriod: dayPeriod === undefined ? null : toFontSubset(dayPeriod) };
};

/** The day of the month of an ISO time, in `ctx.timeZone` (1 to 31) [PROPOSED, ADR-0024]. */
const dayOfMonth = (ctx: Ctx, iso: string): number =>
  Number(new Intl.DateTimeFormat('en-US', { day: 'numeric', timeZone: ctx.timeZone, numberingSystem: latn }).format(parseIso(iso)));

/** The name of the month of an ISO time, in `ctx.timeZone`, long ("December") or short ("Dec") [PROPOSED, ADR-0024]. */
const month = (ctx: Ctx, iso: string, style: 'long' | 'short' = 'long'): string =>
  toFontSubset(new Intl.DateTimeFormat(ctx.locale, { month: style, timeZone: ctx.timeZone, numberingSystem: latn }).format(parseIso(iso)));

/** The date of an ISO time, in `ctx.timeZone` (the medium date style of the locale). */
const date = (ctx: Ctx, iso: string): string =>
  toFontSubset(new Intl.DateTimeFormat(ctx.locale, { dateStyle: 'medium', timeZone: ctx.timeZone, numberingSystem: latn }).format(parseIso(iso)));

/**
 * The day of the week of an ISO time, in `ctx.timeZone`, as the full name of the locale
 * ("Wednesday", "miércoles") [PROPOSED, ADR-0018]. For the `clock` widget (card 2.19).
 */
const weekday = (ctx: Ctx, iso: string, style: 'long' | 'short' = 'long'): string =>
  toFontSubset(new Intl.DateTimeFormat(ctx.locale, { weekday: style, timeZone: ctx.timeZone, numberingSystem: latn }).format(parseIso(iso)));

/**
 * The day of the week of a local date (`YYYY-MM-DD`, for example a day of a forecast), short
 * ("Thu") or long [PROPOSED, ADR-0024]. A local date has no time zone: it does not move with
 * `ctx.timeZone`.
 */
const weekdayOfDate = (ctx: Ctx, localDate: string, style: 'long' | 'short' = 'short'): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) throw new RangeError(`fmt: not a local date (YYYY-MM-DD): ${localDate}`);
  const date = parseIso(`${localDate}T12:00:00Z`);
  return toFontSubset(new Intl.DateTimeFormat(ctx.locale, { weekday: style, timeZone: 'UTC', numberingSystem: latn }).format(date));
};

/**
 * The local date of an ISO time in `ctx.timeZone`, as `YYYY-MM-DD` [PROPOSED, ADR-0027]. A widget
 * computes the days of a calendar from it with whole-number arithmetic (no `Date`), and writes
 * their names with `weekdayOfDate` and `monthOfDate`.
 */
const localDate = (ctx: Ctx, iso: string): string => {
  const parts = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: ctx.timeZone, numberingSystem: latn }).formatToParts(parseIso(iso));
  const partOf = (type: Intl.DateTimeFormatPartTypes): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${partOf('year').padStart(4, '0')}-${partOf('month')}-${partOf('day')}`;
};

/**
 * The name of the month of a local date (`YYYY-MM-DD`), long ("December") or short ("Dec"), and
 * with the year in the form of the locale ("December 2026", "diciembre de 2026") when `withYear`
 * is true [PROPOSED, ADR-0027]. A local date has no time zone: it does not move with `ctx.timeZone`.
 */
const monthOfDate = (ctx: Ctx, localDate: string, options: { style?: 'long' | 'short'; withYear?: boolean } = {}): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) throw new RangeError(`fmt: not a local date (YYYY-MM-DD): ${localDate}`);
  const date = parseIso(`${localDate}T12:00:00Z`);
  return toFontSubset(
    new Intl.DateTimeFormat(ctx.locale, { month: options.style ?? 'long', ...(options.withYear === true ? { year: 'numeric' } : {}), timeZone: 'UTC', numberingSystem: latn }).format(date),
  );
};

/**
 * A number in the form of the locale with exactly `fractionDigits` decimals (default 0)
 * [PROPOSED, ADR-0027], for an amount with a unit that is not a currency ("3.2", "3,2").
 */
const number = (ctx: Ctx, n: number, options: { fractionDigits?: number } = {}): string =>
  toFontSubset(
    new Intl.NumberFormat(ctx.locale, { minimumFractionDigits: options.fractionDigits ?? 0, maximumFractionDigits: options.fractionDigits ?? 0, numberingSystem: latn }).format(n),
  );

export const fmt = { price, percent, number, time, date, weekday, weekdayOfDate, clockParts, dayOfMonth, month, localDate, monthOfDate } as const;
