import { describe, expect, it } from 'vitest';
import { exampleFor, weatherCurrent } from './index.js';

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

describe('weather.current example at a time (ADR-0027)', () => {
  it('is the example itself at the time of the example', () => {
    expect(exampleFor(weatherCurrent, 'full', undefined, new Date('2026-12-04T12:34:00Z'))).toEqual(weatherCurrent.examples.full);
  });

  it('starts the hourly forecast at the hour of now, with the same chances and amounts', () => {
    const example = exampleFor(weatherCurrent, 'full', undefined, new Date('2026-12-09T09:41:00Z'));
    const hours = example.hours ?? [];
    expect(hours[0]?.time).toBe('2026-12-09T09:00:00.000Z');
    expect(hours.at(-1)?.time).toBe('2026-12-10T08:00:00.000Z');
    expect(hours.map((hour) => hour.precipitationProbability)).toEqual(weatherCurrent.examples.full.hours?.map((hour) => hour.precipitationProbability));
    expect(weatherCurrent.data.safeParse(example).success).toBe(true);
  });

  it('leaves an example with no hours as it is', () => {
    expect(exampleFor(weatherCurrent, 'minimal', undefined, new Date('2026-12-09T09:41:00Z'))).toEqual(weatherCurrent.examples.minimal);
  });
});
