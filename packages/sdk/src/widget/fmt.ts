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

/** The hour and the minute of an ISO time, in `ctx.timeZone`. */
const time = (ctx: Ctx, iso: string): string =>
  toFontSubset(
    new Intl.DateTimeFormat(ctx.locale, { hour: '2-digit', minute: '2-digit', timeZone: ctx.timeZone, numberingSystem: latn }).format(parseIso(iso)),
  );

/** The date of an ISO time, in `ctx.timeZone` (the medium date style of the locale). */
const date = (ctx: Ctx, iso: string): string =>
  toFontSubset(new Intl.DateTimeFormat(ctx.locale, { dateStyle: 'medium', timeZone: ctx.timeZone, numberingSystem: latn }).format(parseIso(iso)));

/**
 * The day of the week of an ISO time, in `ctx.timeZone`, as the full name of the locale
 * ("Wednesday", "miércoles") [PROPOSED, ADR-0018]. For the `clock` widget (card 2.19).
 */
const weekday = (ctx: Ctx, iso: string): string =>
  toFontSubset(new Intl.DateTimeFormat(ctx.locale, { weekday: 'long', timeZone: ctx.timeZone, numberingSystem: latn }).format(parseIso(iso)));

export const fmt = { price, percent, time, date, weekday } as const;
