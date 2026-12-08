import { describe, expect, it } from 'vitest';
import { weatherCurrent } from './index.js';

const rejectedPaths = (input: unknown) => {
  const result = weatherCurrent.data.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
};

describe('weather.current days (ADR-0024)', () => {
  it('stays valid without days: the field is an addition', () => {
    expect(rejectedPaths(weatherCurrent.examples.minimal)).toEqual([]);
  });

  it('rejects a day whose date is not a local date (YYYY-MM-DD) and names the field', () => {
    const day = { date: '2026-12-05T00:00:00Z', condition: 'rain', high: 19, low: 12 };
    expect(rejectedPaths({ ...weatherCurrent.examples.minimal, days: [day] })).toEqual(['days.0.date']);
  });

  it('accepts at most 7 days', () => {
    const day = { date: '2026-12-05', condition: 'clear', high: 19, low: 12 };
    expect(rejectedPaths({ ...weatherCurrent.examples.minimal, days: Array.from({ length: 8 }, () => day) })).toEqual(['days']);
  });
});
