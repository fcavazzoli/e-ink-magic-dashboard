# ADR-0022 — Weather provider: Open-Meteo without an API key

- **Status:** Proposed (2026-12-07). tano wants a weather plugin, but tano did not select the vendor. This ADR proposes Open-Meteo as a reversible default, so that card 2.9 can continue. tano can accept it, change it or replace it
- **Update (2026-12-07):** [ADR-0024](0024-widget-layouts-frames-and-fine-grid.md) proposes `forecast_days: 4` and the daily weather code, for the optional `days` of `weather.current`.
- **Date:** 2026-12-07
- **Related:** RFP §6.3, §7.3, §15.3, §18.9; INV-010; AGENTS.md rules 2, 3, 9 and 14; [ADR-0011](0011-widgets-and-providers-as-plugins.md), [ADR-0016](0016-fonts-and-themes.md), [ADR-0018](0018-phase-1-implementation-defaults.md), [ADR-0019](0019-price-provider-coinbase.md); [plan](../plan.md) card 2.9; pending decision 9 of the [ADR index](README.md)

## Context

The MVP exit (RFP §15.3) needs a weather widget, and RFP §18.9 asks for a decision about the weather vendor, its quota and the location model. Card 2.9 makes the capability `weather.current`, a weather provider and a `weather` widget.

The vault is not implemented until [ADR-0006](0006-authentication-and-pairing.md) is accepted (AGENTS.md rule 14). A provider that needs an API key shows as disabled in the editor until then. For the price provider, tano selected a service with no API key ([ADR-0019](0019-price-provider-coinbase.md)).

Research on 2026-12-07 (the pages were read on that day; the facts are not from memory):

| Finding | Source | Confidence |
|---|---|---|
| The forecast endpoint is `GET https://api.open-meteo.com/v1/forecast` with `latitude` and `longitude` (WGS84). `current` and `daily` take lists of variables. `temperature_unit` is `celsius` (default) or `fahrenheit`; `wind_speed_unit` is `kmh` (default), `ms`, `mph` or `kn`. `timezone` is `GMT` by default; `auto` gives the time zone of the coordinates; `timezone` is necessary with `daily`. `forecast_days` is 0 to 16 (default 7) | [open-meteo.com/en/docs](https://open-meteo.com/en/docs) | High (official docs) |
| "Current conditions are based on 15-minutely weather model data." The example `interval` of `current` is 900 s | Docs | High (official docs) |
| The WMO weather codes 0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 97 and 99, with their descriptions (table of section "Weather codes" below). Codes 96 and 99 come only from models with a hail forecast; the other models give 95 and 97 | Docs, section "WMO Weather interpretation codes" | High (official docs) |
| An error (for example a parameter that is not correct) is HTTP 400 with the body `{"error": true, "reason": "..."}` | Docs, section "Errors"; observed with `latitude=200` | High (official docs and observed) |
| Free API: "You may only use the free API services for non-commercial purposes." "Personal home automation purposes" is an example of non-commercial use. No API key is necessary for the free API; the `apikey` parameter is only for commercial use, on a server with the prefix `customer-` | [open-meteo.com/en/terms](https://open-meteo.com/en/terms), docs | High (official docs) |
| Free limits: less than 10,000 API calls each day, 5,000 each hour and 600 each minute (300,000 each month in the table). The limits apply for each IP address and application | Terms | High (official docs) |
| The data has the licence CC BY 4.0. The licence page asks to "give appropriate credit, provide a link to the licence", and to put a link next to each place where Open-Meteo data shows, for example "Weather data by Open-Meteo.com" | Terms and [open-meteo.com/en/licence](https://open-meteo.com/en/licence) | High (official docs) |
| A response with `current` and `daily` has `current_units` (for example `temperature_2m` = `°C` or `°F`, `wind_speed_10m` = `km/h` or `mp/h`), `current` (one number for each variable, with `time` and `interval`), `daily_units` and `daily` (one array for each variable, index 0 = the first day). Responses have the headers `x-ratelimit-limit: 600.0` and `x-ratelimit-window: 60` | `pnpm record open-meteo` and a live call, 2026-12-07 | High (observed) |

The docs do not show a `current_units` example. The shape above comes from the recorded responses.

## Decision

RFP §7.3 lists the fields of `weather.current` as "location, temperature, condition, semantic icon, timestamp". In this ADR: the location is the query (`latitude`, `longitude`) and the `label` setting of the widget; the temperature is `temperature`; the condition and the semantic icon are the one `condition` value (with `isDay`), and the widget draws the icon from it; the timestamp is `observedAt` of the snapshot, as for `market.quote`.

### Proposed: the vendor

The first provider of the capability `weather.current` is **Open-Meteo** (`api.open-meteo.com`), **with no API key and no account**, through the free API.

Reasons: no key, so the provider does not wait for the vault (as ADR-0019); one request gives the current values and the high and the low of today; the free limits are much larger than the use of one device; a home dashboard is "personal home automation", the example of non-commercial use of the terms.

### Proposed: implementation defaults of card 2.9

| Topic | Default | Why | Alternative if it does not work |
|---|---|---|---|
| Location model | The query of `weather.current` has `latitude` (−90 to 90) and `longitude` (−180 to 180) in degrees, and `units`. The user types the coordinates in the editor. The name of the place is the `label` setting of the widget, not data of the provider | No geocoding call and no second host. Each provider of `weather.current` can use coordinates | A geocoding search in the editor (a second host, for example the geocoding API of Open-Meteo) |
| Units | `units`: `metric` (°C and km/h, the default) or `imperial` (°F and mph). The provider sends `temperature_unit` and `wind_speed_unit`. The data repeats `units`. Humidity is in percent | Two systems cover the users; a widget does not convert | Separate settings for the temperature and the wind |
| Request | One request for each run: `GET /v1/forecast` with `current=temperature_2m,apparent_temperature,relative_humidity_2m,is_day,weather_code,wind_speed_10m`, `daily=temperature_2m_max,temperature_2m_min`, the two unit parameters, `timezone=auto` and `forecast_days=1`. The URL is the same for a query at each refresh | `testProvider` replays a recording (it compares each query parameter). `timezone=auto` makes index 0 of `daily` the local day of the place | — |
| Data | `temperature`, `condition`, `isDay` and `units` are required. `apparentTemperature`, `humidity`, `windSpeed` and `today` (`high` and `low`) are optional: the provider leaves out a value that the service gives as `null`, and `today` when the high or the low is `null` | The capability lets each provider give what it has | — |
| Unit check | If `current_units.temperature_2m` (or a daily temperature unit) is not the requested unit (`°C` or `°F`), the provider gives the error code `schema` | A wrong unit would show a wrong number that looks correct | — |
| Weather codes | The table of section "Weather codes". A code that is not in the table gives the error code `schema` | The table is a judgment for some codes (see the table). An unknown code must not show a wrong condition | An `unknown` condition in the capability (an addition) |
| Errors | The SDK gives the codes of 401, 429, 5xx and a timeout. An HTTP 400 gives the code `unknown` with the fixed text of the SDK. The `reason` text of the service never goes into a `SlotError` (AGENTS.md rule 9) | No `mapError`: Open-Meteo has no 404 or other status with a meaning for the user | A `mapError` for 400 if the editor needs a clearer text |
| Quota of the manifest | `quota: { perMinute: 6 }`. `ProviderQuota` has only `perMinute` and `perMonth`. 6 requests in each minute are at most 8,640 in one day, 360 in one hour and 267,840 in 31 days: each documented limit holds. No `perMonth`: it adds nothing to `perMinute: 6`, and the gate of `perMonth` refuses while the clock of the Pi is not synchronized | The tightest documented limit is the daily one (10,000), and the manifest cannot give a daily value | `perDay` in `ProviderQuota` (an SDK change). With `perMinute: 6`, more than 6 weather keys that start together at boot can get `rate_limited` for their first run, as ADR-0019 describes for the price provider (not tested for this provider). One dashboard has few weather tiles |
| Freshness of the widget | `freshness.maxAgeMs` = 30 min | Open-Meteo gives values of 15 min; RFP §6.3 proposes 15 to 30 min for the weather | 15 min |
| Widget | The `weather` widget draws the condition icon with inline SVG shapes of the renderer allowlist (no emoji, no image file: the kit and `pnpm preview` cannot draw a file of `assets/` today), the temperature in whole degrees with `°C` or `°F`, the condition as text (English or Spanish) and the high and the low of today. Colors only from the theme. It shows no vendor name: it works with each provider of `weather.current`. **Update (2026-12-07):** the tile follows ADR-0023, section "Panel tiles": a rule of 2 px in `fg` on top and the label of the place in `fg`. **Update (2026-12-07, Proposed):** the icons use more theme colors (red rays of the sun, blue cloud outlines, a dark storm cloud), see ADR-0025, section "Weather icons" | ADR-0011, ADR-0016 | Icons as files in `assets/` when the kit supports them |
| Hosts of the manifest | `api.open-meteo.com` only | ADR-0011 ("Restricted network") | — |
| Auth of the manifest | `noAuth()` | No key, no account | — |

### Weather codes

The descriptions are the descriptions of the docs. The condition is the value of `weather.current` [PROPOSED].

| Code | Description in the docs | Condition | Note |
|---|---|---|---|
| 0 | Clear sky | `clear` | |
| 1 | Mainly clear | `clear` | Judgment: could also be `partly-cloudy` |
| 2 | Partly cloudy | `partly-cloudy` | |
| 3 | Overcast | `cloudy` | |
| 45, 48 | Fog, Depositing rime fog | `fog` | |
| 51, 53, 55 | Light, moderate, dense drizzle | `drizzle` | |
| 56, 57 | Light, dense freezing drizzle | `drizzle` | Judgment: no `freezing` condition |
| 61, 63, 65 | Slight, moderate, heavy rain | `rain` | |
| 66, 67 | Light, heavy freezing rain | `rain` | Judgment: no `freezing` condition |
| 71, 73, 75 | Slight, moderate, heavy snowfall | `snow` | |
| 77 | Snow grains | `snow` | |
| 80, 81, 82 | Slight, moderate, violent rain showers | `showers` | |
| 85, 86 | Slight, heavy snow showers | `snow` | Judgment: `showers` is for rain |
| 95, 97 | Thunderstorm, Heavy thunderstorm | `thunderstorm` | |
| 96, 99 | Thunderstorm with slight hail, with heavy hail | `thunderstorm` | |

## Consequences

- Card 2.9 adds the capability `weather.current` (it needs a review by the maintainer, as each new capability), the `open-meteo` provider and the `weather` widget. It does not need the vault, and it does not need the image cache.
- The location that the user types goes to Open-Meteo in the URL of each request. The server logs only the host and the path of a provider request ([threat model](../security/threat-model.md), boundary 2).
- The device uses the free API. If tano uses the device for a commercial purpose, the terms require the paid API (with a key, so it waits for the vault).
- The plan and the ADR index no longer say that the weather vendor ADR is "not open yet". The MVP exit still waits for this ADR to be accepted, or for a different decision of tano.

## Open questions

- **The vendor (owner decision).** tano did not select Open-Meteo. An alternative vendor that needs a key waits for the vault. This ADR did not compare other vendors.
- **Attribution (owner decision).** The licence asks for a link to Open-Meteo next to each place where its data shows. An e-paper tile cannot show a link, and the `weather` widget does not know the provider. Options: a text "Weather data by Open-Meteo.com" in the editor next to the provider (the editor has links), a credit in the docs of the device, or a small text on the tile (the widget would then need the name of the provider from the binding). This ADR implements none of them.
- **Non-commercial use (owner decision).** The free API is only for non-commercial use. A personal home dashboard is in the examples of the terms. A device that is sold, or used in a business, is not.
- **The shared IP address.** The limits apply for each IP address. Other devices behind the same router that use Open-Meteo share the limits. One device uses at most 8,640 requests in one day (the quota of the manifest), and about 50 to 60 in one day with one key (the scheduler requests a key every `maxAgeMs` − (`minIntervalMs` of the profile + 30 s), so every 26.5 min on the HAT (E): about 54 in one day; `apps/server/src/scheduler/plan.ts`).
- **`perDay` in `ProviderQuota`.** A daily quota would let the manifest give the documented limits directly. It is an SDK change, outside card 2.9.
