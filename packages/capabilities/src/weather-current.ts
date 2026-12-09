import { z } from 'zod';
import { defineCapability } from './capability.js';

// The current weather at one place (RFP §7.3, card 2.9). NOT APPROVED: a new capability waits
// for the review of the maintainer (AGENTS.md). The time of the data is `observedAt` of the
// snapshot, as for `market.quote`. The location is the query (latitude and longitude); the name
// of the place is a setting of the widget, because a provider does not always give one.
// After the review, a change must only add (an optional field, a query field with a default):
// an incompatible change is a new capability.

const HOUR_MS = 3_600_000;

/** The unit systems of the query and of the data. */
export const weatherUnits = ['metric', 'imperial'] as const;

/**
 * The normalized weather conditions: a widget draws one icon and one text for each. A provider
 * maps the codes of its service to these values.
 */
export const weatherConditions = [
  'clear',
  'partly-cloudy',
  'cloudy',
  'fog',
  'drizzle',
  'rain',
  'snow',
  'showers',
  'thunderstorm',
] as const;

export const weatherCurrent = defineCapability({
  id: 'weather.current',
  query: z.object({
    latitude: z.number().min(-90).max(90).describe('Latitude of the place in degrees (WGS84), from -90 (south) to 90 (north).'),
    longitude: z.number().min(-180).max(180).describe('Longitude of the place in degrees (WGS84), from -180 (west) to 180 (east).'),
    units: z
      .enum(weatherUnits)
      .default('metric')
      .describe('metric: temperatures in °C and wind speed in km/h. imperial: temperatures in °F and wind speed in mph.'),
  }),
  data: z.object({
    temperature: z.number().describe('The air temperature now, in the temperature unit of `units`.'),
    apparentTemperature: z
      .number()
      .optional()
      .describe('The temperature that a person feels now (wind and humidity included), in the temperature unit of `units`.'),
    condition: z
      .enum(weatherConditions)
      .describe(
        'The weather now: clear, partly-cloudy, cloudy, fog, drizzle, rain, snow, showers (short periods of rain) or thunderstorm.',
      ),
    isDay: z.boolean().describe('True between sunrise and sunset at the place. A widget can draw a moon in place of a sun.'),
    humidity: z.number().min(0).max(100).optional().describe('The relative humidity now, in percent (0 to 100).'),
    windSpeed: z.number().min(0).optional().describe('The wind speed now, in the speed unit of `units`.'),
    today: z
      .object({
        high: z.number().describe('The highest temperature of today, in the temperature unit of `units`.'),
        low: z.number().describe('The lowest temperature of today, in the temperature unit of `units`.'),
      })
      .optional()
      .describe('The forecast of today at the place (its local day), if the provider has it.'),
    days: z
      .array(
        z.object({
          date: z.iso.date().describe('The local date of the day at the place (YYYY-MM-DD).'),
          condition: z.enum(weatherConditions).describe('The main weather of the day.'),
          high: z.number().describe('The highest temperature of the day, in the temperature unit of `units`.'),
          low: z.number().describe('The lowest temperature of the day, in the temperature unit of `units`.'),
        }),
      )
      .max(7)
      .optional()
      .describe(
        'The forecast of the next days at the place, from tomorrow, one item for each day in date order (at most 7) [PROPOSED, ADR-0024]. A provider gives the days that it has.',
      ),
    hours: z
      .array(
        z.object({
          time: z.iso.datetime().describe('The start of the hour, in ISO 8601 UTC.'),
          precipitationProbability: z
            .number()
            .min(0)
            .max(100)
            .optional()
            .describe('The chance of precipitation (rain, showers or snow) in the hour, in percent (0 to 100).'),
          precipitation: z
            .number()
            .min(0)
            .optional()
            .describe('The total precipitation of the hour: in mm with metric units, in inches with imperial units.'),
        }),
      )
      .max(48)
      .optional()
      .describe(
        'The forecast of the next hours at the place, from the current hour, one item for each hour in time order (at most 48) [PROPOSED, ADR-0027]. A provider gives the hours that it has.',
      ),
    units: z
      .enum(weatherUnits)
      .describe(
        'The units of all values: metric (°C, km/h, mm) or imperial (°F, mph, inches). Humidity and the chance of precipitation are always in percent.',
      ),
  }),
  examples: {
    full: {
      temperature: 21.4,
      apparentTemperature: 20.1,
      condition: 'partly-cloudy',
      isDay: true,
      humidity: 58,
      windSpeed: 14.2,
      today: { high: 24.8, low: 13.6 },
      days: [
        { date: '2026-12-05', condition: 'rain', high: 19.2, low: 12.1 },
        { date: '2026-12-06', condition: 'cloudy', high: 21.7, low: 13 },
        { date: '2026-12-07', condition: 'clear', high: 26.3, low: 15.4 },
      ],
      // The next 24 hours: a band of rain in the evening.
      hours: [
        { time: '2026-12-04T12:00:00.000Z', precipitationProbability: 5, precipitation: 0 },
        { time: '2026-12-04T13:00:00.000Z', precipitationProbability: 5, precipitation: 0 },
        { time: '2026-12-04T14:00:00.000Z', precipitationProbability: 10, precipitation: 0 },
        { time: '2026-12-04T15:00:00.000Z', precipitationProbability: 20, precipitation: 0.1 },
        { time: '2026-12-04T16:00:00.000Z', precipitationProbability: 45, precipitation: 0.6 },
        { time: '2026-12-04T17:00:00.000Z', precipitationProbability: 70, precipitation: 1.8 },
        { time: '2026-12-04T18:00:00.000Z', precipitationProbability: 85, precipitation: 3.2 },
        { time: '2026-12-04T19:00:00.000Z', precipitationProbability: 80, precipitation: 2.4 },
        { time: '2026-12-04T20:00:00.000Z', precipitationProbability: 60, precipitation: 1.1 },
        { time: '2026-12-04T21:00:00.000Z', precipitationProbability: 40, precipitation: 0.4 },
        { time: '2026-12-04T22:00:00.000Z', precipitationProbability: 25, precipitation: 0.1 },
        { time: '2026-12-04T23:00:00.000Z', precipitationProbability: 15, precipitation: 0 },
        { time: '2026-12-05T00:00:00.000Z', precipitationProbability: 10, precipitation: 0 },
        { time: '2026-12-05T01:00:00.000Z', precipitationProbability: 10, precipitation: 0 },
        { time: '2026-12-05T02:00:00.000Z', precipitationProbability: 5, precipitation: 0 },
        { time: '2026-12-05T03:00:00.000Z', precipitationProbability: 5, precipitation: 0 },
        { time: '2026-12-05T04:00:00.000Z', precipitationProbability: 0, precipitation: 0 },
        { time: '2026-12-05T05:00:00.000Z', precipitationProbability: 0, precipitation: 0 },
        { time: '2026-12-05T06:00:00.000Z', precipitationProbability: 0, precipitation: 0 },
        { time: '2026-12-05T07:00:00.000Z', precipitationProbability: 5, precipitation: 0 },
        { time: '2026-12-05T08:00:00.000Z', precipitationProbability: 10, precipitation: 0 },
        { time: '2026-12-05T09:00:00.000Z', precipitationProbability: 20, precipitation: 0.1 },
        { time: '2026-12-05T10:00:00.000Z', precipitationProbability: 30, precipitation: 0.2 },
        { time: '2026-12-05T11:00:00.000Z', precipitationProbability: 25, precipitation: 0.1 },
      ],
      units: 'metric',
    },
    minimal: { temperature: 21.4, condition: 'clear', isDay: true, units: 'metric' },
    // Buenos Aires.
    query: { latitude: -34.61, longitude: -58.38, units: 'metric' },
    // The hours start at the hour of `now`, so the hourly forecast of the example is always in the
    // future of the device (the example itself starts at 2026-12-04T12:00Z). Only the times move.
    atTime: (example, now) => {
      const first = example.hours?.[0];
      if (example.hours === undefined || first === undefined) return example;
      const shift = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS - Date.parse(first.time);
      return { ...example, hours: example.hours.map((hour) => ({ ...hour, time: new Date(Date.parse(hour.time) + shift).toISOString() })) };
    },
  },
});
