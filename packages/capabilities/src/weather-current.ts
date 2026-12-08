import { z } from 'zod';
import { defineCapability } from './capability.js';

// The current weather at one place (RFP §7.3, card 2.9). NOT APPROVED: a new capability waits
// for the review of the maintainer (AGENTS.md). The time of the data is `observedAt` of the
// snapshot, as for `market.quote`. The location is the query (latitude and longitude); the name
// of the place is a setting of the widget, because a provider does not always give one.
// After the review, a change must only add (an optional field, a query field with a default):
// an incompatible change is a new capability.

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
    units: z
      .enum(weatherUnits)
      .describe('The units of all values: metric (°C, km/h) or imperial (°F, mph). Humidity is always in percent.'),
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
      units: 'metric',
    },
    minimal: { temperature: 21.4, condition: 'clear', isDay: true, units: 'metric' },
    // Buenos Aires.
    query: { latitude: -34.61, longitude: -58.38, units: 'metric' },
  },
});
