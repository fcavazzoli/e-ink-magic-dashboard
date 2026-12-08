import { describe, expect, it } from 'vitest';
import { weatherCurrent } from '@magicdashboard/capabilities';
import { testProvider } from '@magicdashboard/plugin-testing';
import { runProvider, type HttpClient, type HttpResponse, type Timers } from '@magicdashboard/sdk/provider';
import provider from './index.js';

// The `open-meteo` provider (card 2.9, ADR-0022). The kit cases replay the responses that
// `pnpm record open-meteo` recorded from the real service on 2026-12-07 (Buenos Aires in metric
// units, New York in imperial units). The other tests give the provider hand-made forecasts
// through a stub client, to check the rules of ADR-0022 at their limits.

describe('open-meteo with the provider kit', () => {
  it('gives valid data from its recordings, normalizes 401, 429 and a timeout, and requests only its hosts', async () => {
    const report = await testProvider(provider, {
      cases: [
        { name: 'metric', capability: weatherCurrent, query: { latitude: -34.61, longitude: -58.38, units: 'metric' }, recording: 'weather-current.jsonl' },
        { name: 'imperial', capability: weatherCurrent, query: { latitude: 40.71, longitude: -74.01, units: 'imperial' }, recording: 'weather-current-imperial.jsonl' },
      ],
    });
    expect(report.problems).toEqual([]);
    expect(report.cases).toHaveLength(2);
  });
});

type Forecast = {
  current_units: Record<string, string>;
  current: Record<string, number | null>;
  daily_units?: Record<string, string>;
  daily?: Record<string, (number | null)[] | string[]>;
};

/** A forecast as Open-Meteo gives it (the shape of the recording), with the weather code, the unit and the day of `options`. */
const forecast = (options: { code?: number; unit?: '°C' | '°F'; isDay?: 0 | 1 } = {}): Forecast => {
  const unit = options.unit ?? '°C';
  return {
    current_units: { time: 'iso8601', temperature_2m: unit, apparent_temperature: unit, relative_humidity_2m: '%', wind_speed_10m: 'km/h' },
    current: {
      temperature_2m: 25.1,
      apparent_temperature: 25.6,
      relative_humidity_2m: 64,
      is_day: options.isDay ?? 1,
      weather_code: options.code ?? 0,
      wind_speed_10m: 20.9,
    },
    daily_units: { time: 'iso8601', temperature_2m_max: unit, temperature_2m_min: unit, weather_code: 'wmo code' },
    daily: {
      time: ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'],
      temperature_2m_max: [30.7, 28.2, 24.9, 26.4],
      temperature_2m_min: [21.3, 19.8, 17.5, 18.1],
      weather_code: [0, 61, 3, 2],
    },
  };
};

const response = (status: number, body: unknown): HttpResponse => ({
  status,
  headers: {},
  text: async () => JSON.stringify(body),
  json: async () => body,
  bytes: async () => new Uint8Array(),
});

type Request = { url: string; query: Readonly<Record<string, string | number | boolean>> };

/** A client that answers each request with `body`, and keeps the requests. */
const stubClient = (body: unknown, status = 200) => {
  const urls: Request[] = [];
  const client: HttpClient = {
    request: async (url, init) => {
      urls.push({ url, query: init.query ?? {} });
      return response(status, body);
    },
  };
  return { client, urls };
};

const noTimers: Timers = { after: () => () => {} };

const run = (client: HttpClient, query: unknown = { latitude: -34.61, longitude: -58.38 }) =>
  runProvider(provider, weatherCurrent, { query, config: {}, http: client, timers: noTimers });

describe('open-meteo data', () => {
  it('gives the current values, today and the metric units by default', async () => {
    expect(await run(stubClient(forecast({ code: 2 })).client)).toEqual({
      ok: true,
      data: {
        temperature: 25.1,
        apparentTemperature: 25.6,
        condition: 'partly-cloudy',
        isDay: true,
        humidity: 64,
        windSpeed: 20.9,
        today: { high: 30.7, low: 21.3 },
        days: [
          { date: '2026-12-08', condition: 'rain', high: 28.2, low: 19.8 },
          { date: '2026-12-09', condition: 'cloudy', high: 24.9, low: 17.5 },
          { date: '2026-12-10', condition: 'partly-cloudy', high: 26.4, low: 18.1 },
        ],
        units: 'metric',
      },
    });
  });

  it('asks for °C and km/h in metric, and for °F and mph in imperial', async () => {
    const metric = stubClient(forecast());
    await run(metric.client);
    const imperial = stubClient(forecast({ unit: '°F' }));
    const result = await run(imperial.client, { latitude: 40.71, longitude: -74.01, units: 'imperial' });
    const params = (request: Request | undefined) => ({
      temperature: request?.query['temperature_unit'],
      wind: request?.query['wind_speed_unit'],
    });
    expect(params(metric.urls[0])).toEqual({ temperature: 'celsius', wind: 'kmh' });
    expect(params(imperial.urls[0])).toEqual({ temperature: 'fahrenheit', wind: 'mph' });
    expect(result).toMatchObject({ ok: true, data: { units: 'imperial' } });
  });

  it('asks for today in the time zone of the place, so the high and the low are of its local day', async () => {
    const { client, urls } = stubClient(forecast());
    await run(client);
    expect(urls[0]?.query).toMatchObject({ timezone: 'auto', forecast_days: 4 });
  });

  it('gives the next 3 days after today, each with its date, condition, high and low', async () => {
    const result = await run(stubClient(forecast()).client);
    expect(result).toMatchObject({
      ok: true,
      data: {
        today: { high: 30.7, low: 21.3 },
        days: [
          { date: '2026-12-08', condition: 'rain', high: 28.2, low: 19.8 },
          { date: '2026-12-09', condition: 'cloudy', high: 24.9, low: 17.5 },
          { date: '2026-12-10', condition: 'partly-cloudy', high: 26.4, low: 18.1 },
        ],
      },
    });
  });

  it('stops the days at the first day with a missing value or an unknown code, so the list has no gap', async () => {
    const body = forecast();
    body.daily = { ...body.daily, weather_code: [0, 61, 42, 2] };
    const result = await run(stubClient(body).client);
    expect(result.ok && result.data.days).toEqual([{ date: '2026-12-08', condition: 'rain', high: 28.2, low: 19.8 }]);
    const noCodes = forecast();
    delete noCodes.daily?.['weather_code'];
    const without = await run(stubClient(noCodes).client);
    expect(without.ok && without.data.days).toBeUndefined();
  });

  it('gives a night as isDay false', async () => {
    expect(await run(stubClient(forecast({ isDay: 0 })).client)).toMatchObject({ ok: true, data: { isDay: false } });
  });

  it('leaves out the values that the service gives as null, and today when a high or a low is null', async () => {
    const body = forecast();
    body.current['apparent_temperature'] = null;
    body.current['relative_humidity_2m'] = null;
    body.current['wind_speed_10m'] = null;
    body.daily = { time: ['2026-12-07'], temperature_2m_max: [30.7], temperature_2m_min: [null] };
    expect(await run(stubClient(body).client)).toEqual({
      ok: true,
      data: { temperature: 25.1, condition: 'clear', isDay: true, units: 'metric' },
    });
  });
});

describe('open-meteo weather codes', () => {
  // The WMO code table of the Open-Meteo docs (2026-12-07) and the condition of ADR-0022.
  const table: [number, string][] = [
    [0, 'clear'], [1, 'clear'], [2, 'partly-cloudy'], [3, 'cloudy'],
    [45, 'fog'], [48, 'fog'],
    [51, 'drizzle'], [53, 'drizzle'], [55, 'drizzle'], [56, 'drizzle'], [57, 'drizzle'],
    [61, 'rain'], [63, 'rain'], [65, 'rain'], [66, 'rain'], [67, 'rain'],
    [71, 'snow'], [73, 'snow'], [75, 'snow'], [77, 'snow'],
    [80, 'showers'], [81, 'showers'], [82, 'showers'],
    [85, 'snow'], [86, 'snow'],
    [95, 'thunderstorm'], [96, 'thunderstorm'], [97, 'thunderstorm'], [99, 'thunderstorm'],
  ];

  it.each(table)('code %i shows as %s', async (code, condition) => {
    expect(await run(stubClient(forecast({ code })).client)).toMatchObject({ ok: true, data: { condition } });
  });

  it('a code that is not in the table gives schema, not a wrong condition', async () => {
    expect(await run(stubClient(forecast({ code: 4 })).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
  });
});

describe('open-meteo errors', () => {
  it('a response without the current temperature gives schema', async () => {
    const body = forecast();
    delete body.current['temperature_2m'];
    expect(await run(stubClient(body).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
  });

  it('a body that is not a forecast gives schema', async () => {
    expect(await run(stubClient({ hello: 'world' }).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
    expect(await run(stubClient([1, 2, 3]).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
  });

  it('a temperature in a different unit than the query asked for gives schema, not a wrong number', async () => {
    expect(await run(stubClient(forecast({ unit: '°F' })).client)).toMatchObject({ ok: false, error: { code: 'schema' } });
  });

  it('an HTTP 400 gives a fixed text, never the reason text of the service', async () => {
    const result = await run(stubClient({ error: true, reason: 'Latitude must be in range of -90 to 90°. Given: 200.0.' }, 400).client);
    expect(result).toMatchObject({ ok: false, error: { code: 'unknown' } });
    expect(JSON.stringify(result)).not.toContain('Latitude');
  });

  it('a latitude or a longitude out of range is refused before a request', async () => {
    const { client, urls } = stubClient(forecast());
    expect(await run(client, { latitude: 91, longitude: 0 })).toMatchObject({ ok: false });
    expect(await run(client, { latitude: 0, longitude: -181 })).toMatchObject({ ok: false });
    expect(urls).toEqual([]);
  });
});

describe('open-meteo hours [PROPOSED, ADR-0027]', () => {
  const withHours = (hourly: unknown, unit = 'mm', offset: number | null = -10_800) => ({
    ...forecast(),
    ...(offset === null ? {} : { utc_offset_seconds: offset }),
    hourly_units: { time: 'iso8601', precipitation_probability: '%', precipitation: unit },
    hourly,
  });

  it('gives the next hours in UTC: the local time of the place minus its UTC offset', async () => {
    const hourly = { time: ['2026-12-07T23:00', '2026-12-08T00:00'], precipitation_probability: [20, 85], precipitation: [0, 2.4] };
    const result = await run(stubClient(withHours(hourly)).client);
    expect(result).toMatchObject({
      ok: true,
      data: {
        hours: [
          { time: '2026-12-08T02:00:00.000Z', precipitationProbability: 20, precipitation: 0 },
          { time: '2026-12-08T03:00:00.000Z', precipitationProbability: 85, precipitation: 2.4 },
        ],
      },
    });
  });

  it('requests the hours in the unit of the query and refuses a precipitation in another unit', async () => {
    const hourly = { time: ['2026-12-07T23:00'], precipitation_probability: [20], precipitation: [0.1] };
    const { client, urls } = stubClient(withHours(hourly, 'mm'));
    await run(client);
    expect(urls[0]?.query).toMatchObject({ hourly: 'precipitation_probability,precipitation', precipitation_unit: 'mm', forecast_hours: 24 });
    const imperial = await run(stubClient(withHours(hourly, 'mm')).client, { latitude: 40.71, longitude: -74.01, units: 'imperial' });
    expect(imperial).toEqual({ ok: false, error: { code: 'schema', message: expect.any(String) } });
  });

  it('stops the hours at an hour with no value, and gives no hours without the UTC offset', async () => {
    const hourly = { time: ['2026-12-07T23:00', '2026-12-08T00:00', '2026-12-08T01:00'], precipitation_probability: [20, null, 40], precipitation: [0, null, 1] };
    const gap = await run(stubClient(withHours(hourly)).client);
    expect(gap.ok && gap.data.hours).toHaveLength(1);
    const noOffset = await run(stubClient(withHours(hourly, 'mm', null)).client);
    expect(noOffset.ok && noOffset.data.hours).toBeUndefined();
  });
});
