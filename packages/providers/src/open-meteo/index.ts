import { weatherCurrent } from '@magicdashboard/capabilities';
import { defineProvider, fetcher, ProviderError, z, type HttpResponse } from '@magicdashboard/sdk/provider';
import { manifest } from './manifest.js';

// The runtime of the `open-meteo` provider (card 2.9, ADR-0022, all [PROPOSED]). Server only. It
// uses only the `http` that it receives and only the host of its manifest. The SDK applies the
// timeout, the retries, the quota and the error codes of 401, 429 and 5xx: this file does not do
// them again. One run = one request to the forecast endpoint, with a fixed list of variables, so
// the URL is the same for a query at each refresh and `testProvider` replays the recording.
//
// The HTTP 400 of Open-Meteo has a `reason` text; the provider does not copy it into an error
// (AGENTS.md rule 9: a `SlotError` never carries the text of the service).

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

/** The current variables of the request, in the order of the URL. */
const CURRENT = ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'is_day', 'weather_code', 'wind_speed_10m'] as const;
/** The daily variables of the request: the high, the low and the weather of each day. */
const DAILY = ['temperature_2m_max', 'temperature_2m_min', 'weather_code'] as const;
/** Today and the next 3 days [PROPOSED, ADR-0024]: index 0 is today, 1 to 3 go to `days`. */
export const FORECAST_DAYS = 4;

type Condition = z.output<typeof weatherCurrent.data>['condition'];

/**
 * The WMO weather codes of the Open-Meteo docs (open-meteo.com/en/docs, section "WMO Weather
 * interpretation codes", read on 2026-12-07) and their condition [PROPOSED, ADR-0022 row
 * "Weather codes"]. A code that is not in this table gives the error code `schema`.
 */
export const conditionOfCode: Readonly<Record<number, Condition>> = {
  0: 'clear', // Clear sky
  1: 'clear', // Mainly clear
  2: 'partly-cloudy', // Partly cloudy
  3: 'cloudy', // Overcast
  45: 'fog', // Fog
  48: 'fog', // Depositing rime fog
  51: 'drizzle', // Light drizzle
  53: 'drizzle', // Moderate drizzle
  55: 'drizzle', // Dense drizzle
  56: 'drizzle', // Light freezing drizzle
  57: 'drizzle', // Dense freezing drizzle
  61: 'rain', // Slight rain
  63: 'rain', // Moderate rain
  65: 'rain', // Heavy rain
  66: 'rain', // Light freezing rain
  67: 'rain', // Heavy freezing rain
  71: 'snow', // Slight snowfall
  73: 'snow', // Moderate snowfall
  75: 'snow', // Heavy snowfall
  77: 'snow', // Snow grains
  80: 'showers', // Slight rain showers
  81: 'showers', // Moderate rain showers
  82: 'showers', // Violent rain showers
  85: 'snow', // Slight snow showers
  86: 'snow', // Heavy snow showers
  95: 'thunderstorm', // Thunderstorm
  96: 'thunderstorm', // Thunderstorm with slight hail
  97: 'thunderstorm', // Heavy thunderstorm
  99: 'thunderstorm', // Thunderstorm with heavy hail
};

/** The request parameters of each unit system, and the temperature unit that the response must give. */
const unitParams = {
  metric: { temperature_unit: 'celsius', wind_speed_unit: 'kmh', temperatureUnit: '°C' },
  imperial: { temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', temperatureUnit: '°F' },
} as const;

/** A value that Open-Meteo can give as `null` when the model has no value. */
const maybeNumber = z.number().nullable().optional();

/** The part of the response that the provider reads (observed with `pnpm record open-meteo`, 2026-12-07). */
const responseSchema = z.object({
  current_units: z.object({ temperature_2m: z.string() }),
  current: z.object({
    temperature_2m: z.number(),
    apparent_temperature: maybeNumber,
    relative_humidity_2m: maybeNumber,
    is_day: z.union([z.literal(0), z.literal(1)]),
    weather_code: z.number().int(),
    wind_speed_10m: maybeNumber,
  }),
  daily_units: z.object({ temperature_2m_max: z.string(), temperature_2m_min: z.string() }).optional(),
  daily: z
    .object({
      time: z.array(z.string()).optional(),
      temperature_2m_max: z.array(z.number().nullable()),
      temperature_2m_min: z.array(z.number().nullable()),
      weather_code: z.array(z.number().int().nullable()).optional(),
    })
    .optional(),
});
type Forecast = z.output<typeof responseSchema>;

const forecastOf = async (response: HttpResponse): Promise<Forecast> => {
  let body: unknown;
  try {
    body = await response.json();
  } catch (cause) {
    throw new ProviderError('schema', 'The forecast is not JSON.', { cause });
  }
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) throw new ProviderError('schema', 'The forecast does not have the expected shape.');
  return parsed.data;
};

/** A value of the response, or `undefined` when the service gave none. */
const present = (value: number | null | undefined): number | undefined => (value === null ? undefined : value);

/** The high and the low of today (index 0 of the daily arrays, the local day of the place), if both are there. */
const todayOf = (forecast: Forecast, temperatureUnit: string): { high: number; low: number } | undefined => {
  const { daily, daily_units: units } = forecast;
  if (daily === undefined || units === undefined) return undefined;
  if (units.temperature_2m_max !== temperatureUnit || units.temperature_2m_min !== temperatureUnit) {
    throw new ProviderError('schema', 'The daily temperatures are not in the requested unit.');
  }
  const high = present(daily.temperature_2m_max[0]);
  const low = present(daily.temperature_2m_min[0]);
  return high === undefined || low === undefined ? undefined : { high, low };
};

type Day = { date: string; condition: Condition; high: number; low: number };

/**
 * The days after today (index 1 and up of the daily arrays), in order. A day stops the list when
 * a value is missing or its weather code is unknown: the list never has a gap. The units were
 * checked by `todayOf`.
 */
const daysOf = (forecast: Forecast): Day[] => {
  const { daily } = forecast;
  if (daily?.time === undefined || daily.weather_code === undefined) return [];
  const days: Day[] = [];
  for (let index = 1; index < daily.time.length && days.length < FORECAST_DAYS - 1; index++) {
    const date = daily.time[index];
    const high = present(daily.temperature_2m_max[index]);
    const low = present(daily.temperature_2m_min[index]);
    const code = daily.weather_code[index];
    const condition = code === null || code === undefined ? undefined : conditionOfCode[code];
    if (date === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(date) || high === undefined || low === undefined || condition === undefined) break;
    days.push({ date, condition, high, low });
  }
  return days;
};

export default defineProvider(manifest, {
  fetch: {
    [weatherCurrent.id]: fetcher(weatherCurrent, async ({ query, http }) => {
      const units = unitParams[query.units];
      const response = await http.get(FORECAST_URL, {
        query: {
          latitude: query.latitude,
          longitude: query.longitude,
          current: CURRENT.join(','),
          daily: DAILY.join(','),
          temperature_unit: units.temperature_unit,
          wind_speed_unit: units.wind_speed_unit,
          // `auto`: the time zone of the place, so index 0 of `daily` is today at the place.
          timezone: 'auto',
          forecast_days: FORECAST_DAYS,
        },
      });
      const forecast = await forecastOf(response);
      const { current } = forecast;
      // A different unit would show a wrong number with a correct-looking sign: refuse it.
      if (forecast.current_units.temperature_2m !== units.temperatureUnit) {
        throw new ProviderError('schema', 'The current temperature is not in the requested unit.');
      }
      const condition = conditionOfCode[current.weather_code];
      if (condition === undefined) throw new ProviderError('schema', `Unknown WMO weather code ${current.weather_code}.`);

      const apparentTemperature = present(current.apparent_temperature);
      const humidity = present(current.relative_humidity_2m);
      const windSpeed = present(current.wind_speed_10m);
      const today = todayOf(forecast, units.temperatureUnit);
      const days = daysOf(forecast);
      return {
        temperature: current.temperature_2m,
        ...(apparentTemperature === undefined ? {} : { apparentTemperature }),
        condition,
        isDay: current.is_day === 1,
        ...(humidity === undefined ? {} : { humidity }),
        ...(windSpeed === undefined ? {} : { windSpeed }),
        ...(today === undefined ? {} : { today }),
        ...(days.length === 0 ? {} : { days }),
        units: query.units,
      };
    }),
  },
});
