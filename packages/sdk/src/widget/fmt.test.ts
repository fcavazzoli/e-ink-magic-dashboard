import { describe, expect, it } from 'vitest';
import type { Ctx } from '@magicdashboard/types';
import { fmt } from './index.js';

const ctx = (locale: string, timeZone = 'UTC'): Ctx => ({ now: new Date('2026-01-01T12:00:00Z'), locale, timeZone });
const ar = ctx('es-AR', 'America/Argentina/Buenos_Aires');
const us = ctx('en-US', 'America/Argentina/Buenos_Aires');

// The characters of the font subset (ADR-0016, packages/fonts characterList).
const inFontSubset = (text: string): boolean =>
  [...text].every((char) => {
    const code = char.codePointAt(0) ?? 0;
    return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0x17f && code !== 0xad && code !== 0x149) || '₿°▲▼·…'.includes(char);
  });

describe('fmt', () => {
  it('formats a price by ctx.locale: es-AR and en-US give different texts', () => {
    const inAr = fmt.price(ar, 97_250.5, 'USD');
    const inUs = fmt.price(us, 97_250.5, 'USD');
    expect(inAr).not.toBe(inUs);
    expect(inAr).toContain('97.250,50');
    expect(inUs).toContain('97,250.50');
  });

  it('formats a price in a ticker that is not ISO 4217 with the number (up to 8 decimals) and the code', () => {
    expect(fmt.price(us, 1.5, 'USDT')).toBe('1.5\u00a0USDT');
    expect(fmt.price(us, 1.23456789, 'BTC')).toBe('1.23456789\u00a0BTC');
    expect(fmt.price(ar, 1.23456789, 'BTC')).toBe('1,23456789\u00a0BTC');
  });

  it('keeps the significant digits of a price below 1 in an ISO currency', () => {
    expect(fmt.price(us, 0.00001234, 'USD')).toBe('$0.00001234');
    expect(fmt.price(us, 0.1234, 'USD')).toBe('$0.1234');
    expect(fmt.price(us, 0.5, 'USD')).toBe('$0.50');
    expect(fmt.price(us, 1.5, 'USD')).toBe('$1.50');
  });

  it('writes Latin digits and no bidi marks for a price and a percent in a right-to-left locale', () => {
    const eg = ctx('ar-EG');
    for (const text of [fmt.price(eg, -12_345.6, 'USD'), fmt.percent(eg, -1.85)]) {
      expect(inFontSubset(text), JSON.stringify(text)).toBe(true);
    }
    expect(fmt.price(eg, -12_345.6, 'USD')).toContain('12,345.60');
  });

  it('formats a percent value in percent units by ctx.locale, with a sign', () => {
    expect(fmt.percent(ar, -1.85)).toContain('-1,85');
    expect(fmt.percent(us, -1.85)).toBe('-1.85%');
    expect(fmt.percent(us, 0.42)).toBe('+0.42%');
  });

  it('formats a time in ctx.timeZone: the same instant gives a different hour in a different time zone', () => {
    const iso = '2026-01-01T14:05:00Z';
    expect(fmt.time(ctx('en-GB', 'UTC'), iso)).toBe('14:05');
    expect(fmt.time(ctx('en-GB', 'America/Argentina/Buenos_Aires'), iso)).toBe('11:05');
    expect(fmt.time(ar, iso)).not.toBe(fmt.time(us, iso));
  });

  it('formats a date by ctx.locale and ctx.timeZone', () => {
    const iso = '2026-01-01T02:00:00Z'; // still 31 December in Buenos Aires
    expect(fmt.date(ar, iso)).not.toBe(fmt.date(us, iso));
    expect(fmt.date(ctx('en-US', 'UTC'), iso)).toContain('1');
    expect(fmt.date(us, iso)).toContain('31');
  });

  it('formats the weekday by ctx.locale and ctx.timeZone', () => {
    const iso = '2026-12-10T02:00:00Z'; // Thursday in UTC, still Wednesday in Buenos Aires
    expect(fmt.weekday(ctx('en-US', 'UTC'), iso)).toBe('Thursday');
    expect(fmt.weekday(us, iso)).toBe('Wednesday');
    expect(fmt.weekday(ar, iso)).toBe('miércoles');
  });

  it('writes only characters of the font subset, also in locales that use U+202F or U+2212', () => {
    for (const locale of ['fr-FR', 'sv-SE', 'en-US', 'es-AR', 'de-DE', 'nb-NO']) {
      const c = ctx(locale);
      const texts = [fmt.price(c, -97_250.5, 'USD'), fmt.percent(c, -1.85), fmt.time(c, '2026-01-01T14:05:00Z'), fmt.date(c, '2026-01-01T14:05:00Z'), fmt.weekday(c, '2026-01-01T14:05:00Z')];
      for (const text of texts) expect(inFontSubset(text), `${locale}: ${JSON.stringify(text)}`).toBe(true);
    }
  });

  it('has no relativeTime', () => {
    expect(Object.keys(fmt).sort()).toEqual(['clockParts', 'date', 'dayOfMonth', 'localDate', 'month', 'monthOfDate', 'number', 'percent', 'price', 'time', 'weekday', 'weekdayOfDate']);
  });

  it('rejects a text that is not an ISO date', () => {
    expect(() => fmt.time(us, 'yesterday')).toThrow(RangeError);
  });

  it('gives the hour and the minute of a clock in the hour cycle of the locale, or in the cycle that the widget asks for', () => {
    const late = '2026-12-09T23:55:00.000Z';
    expect(fmt.clockParts(ctx('en-US'), late)).toEqual({ hour: 11, minute: 55, hour24: 23, dayPeriod: 'PM' });
    expect(fmt.clockParts(ctx('en-GB'), late)).toEqual({ hour: 23, minute: 55, hour24: 23, dayPeriod: null });
    expect(fmt.clockParts(ctx('en-US'), late, { hourCycle: 'h23' })).toEqual({ hour: 23, minute: 55, hour24: 23, dayPeriod: null });
    expect(fmt.clockParts(ctx('en-US', 'America/Argentina/Buenos_Aires'), '2026-12-09T03:05:00.000Z', { hourCycle: 'h12' })).toEqual({
      hour: 12,
      minute: 5,
      hour24: 0,
      dayPeriod: 'AM',
    });
  });

  it('writes a time in the 24-hour form when the widget asks for it, also in a 12-hour locale', () => {
    expect(fmt.time(ctx('en-US'), '2026-12-09T23:55:00.000Z', { hourCycle: 'h23' })).toBe('23:55');
    expect(fmt.time(ctx('en-GB'), '2026-12-09T23:55:00.000Z', { hourCycle: 'h12' })).toMatch(/^11:55/);
  });

  it('gives the weekday of a local date of a forecast, the same in each time zone', () => {
    expect(fmt.weekdayOfDate(ctx('en-US', 'Pacific/Kiritimati'), '2026-12-05')).toBe('Sat');
    expect(fmt.weekdayOfDate(ctx('en-US', 'Pacific/Pago_Pago'), '2026-12-05')).toBe('Sat');
    expect(fmt.weekdayOfDate(ctx('es-AR'), '2026-12-05', 'long')).toBe('sábado');
    expect(() => fmt.weekdayOfDate(ctx('en-US'), '2026-12-05T00:00:00Z')).toThrow(RangeError);
  });

  it('gives the day of the month and the month name in ctx.timeZone', () => {
    // 02:00 UTC on 1 January is still 31 December in Buenos Aires.
    expect(fmt.dayOfMonth(us, '2026-01-01T02:00:00Z')).toBe(31);
    expect(fmt.month(us, '2026-01-01T02:00:00Z')).toBe('December');
    expect(fmt.month(ar, '2026-01-01T12:00:00Z', 'short')).toMatch(/^ene/);
  });

  it('writes a number with the decimals of the call in the form of the locale', () => {
    expect(fmt.number(ctx('en-US'), 3.24, { fractionDigits: 1 })).toBe('3.2');
    expect(fmt.number(ar, 3.24, { fractionDigits: 1 })).toBe('3,2');
    expect(fmt.number(ctx('en-US'), 8)).toBe('8');
  });

  it('gives the local date of a time in ctx.timeZone: 01:30 UTC on Jan 1 is still Dec 31 in Buenos Aires', () => {
    expect(fmt.localDate(ctx('en-US', 'UTC'), '2026-01-01T01:30:00Z')).toBe('2026-01-01');
    expect(fmt.localDate(us, '2026-01-01T01:30:00Z')).toBe('2025-12-31');
  });

  it('writes the month of a local date with the year in the form of the locale, and the same text in each time zone', () => {
    expect(fmt.monthOfDate(ctx('en-US'), '2026-12-09', { withYear: true })).toBe('December 2026');
    expect(fmt.monthOfDate(ar, '2026-12-09', { withYear: true })).toBe('diciembre de 2026');
    expect(fmt.monthOfDate(ctx('en-US', 'Pacific/Kiritimati'), '2026-12-01')).toBe('December');
    expect(fmt.monthOfDate(ctx('en-US'), '2026-12-01', { style: 'short' })).toBe('Dec');
    expect(inFontSubset(fmt.monthOfDate(ar, '2026-09-01', { withYear: true }))).toBe(true);
  });
});
