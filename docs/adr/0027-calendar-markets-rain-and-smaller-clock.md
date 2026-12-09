# ADR-0027 — Calendar, market prices from Yahoo Finance, rain and a smaller clock

- **Status:** Proposed (2026-12-08). tano asked for the changes. The values and the designs below are proposals. The new provider `yahoo-finance` and the additions to the capability `weather.current` wait for the review of the maintainer (AGENTS.md).
- **Date:** 2026-12-08
- **Related:** ADR-0011 (plugins, capabilities, `many` slots), ADR-0018 (SDK texts), ADR-0019 (Coinbase), ADR-0022 (Open-Meteo), ADR-0024 (layouts, never-cut text), ADR-0025 (watchlist), INV-019, INV-020

## Context

tano asked for these changes (2026-12-08):

- A **calendar** widget with a day, a week and a month view, and a tiny view that looks like the calendar icon of a phone ("DEC 8"). No events and no Google Calendar: only the dates.
- A **price provider for stocks, bonds, indexes, currencies and commodities**.
- A **table of prices where each row can come from a different provider**, for example BTC, gold, the S&P 500, the Argentine bond AL30 and the euro, all in US dollars.
- A **smaller clock**.
- More **weather formats**: the current weather, the chance and the intensity of rain of the next 24 hours and the forecast of the next 3 days in one tile, with the name of the city.
- A **chance of rain** widget.

Before this ADR:

- The `watchlist` widget (ADR-0025) already is a table with one `market.quote` binding for each row. The core, the server and the editor already accept a different provider for each item of a `many` slot. Only Coinbase gave real quotes, so only crypto rows had real data.
- A provider with an API key needs the vault, and ADR-0006 is Pending (AGENTS.md rule 14). So the new provider must work without a key.
- `weather.current` had no hourly values.

## Decision

### Market data: `yahoo-finance` provider [Proposed, maintainer review]

tano selected Yahoo Finance on 2026-12-08 from these options: Yahoo Finance (no key, all asset classes), Frankfurter (no key, currencies only) and a keyed service after the vault.

| Item | Value | Reason |
|---|---|---|
| Service | `GET https://query1.finance.yahoo.com/v8/finance/chart/<ticker>?range=3mo&interval=60m`, no API key | One request gives the price, the time of the last trade and hourly bars for all windows. Tested on 2026-12-08 with `User-Agent: magicdashboard` and with no `User-Agent` |
| Terms | The endpoint is not documented. The terms of Yahoo do not permit automated use. It can change or stop without notice | tano accepted this risk for a home device. The provider is a plugin: a different provider can replace it with no change to the capability or the widgets |
| Symbols | The query regex of `market.quote` (`[A-Z0-9]{1,10}`) does not change. The provider maps: a currency of a fixed list priced in another currency → the pair (`EUR` in `USD` → `EURUSD=X`); a crypto asset of a fixed list → the pair (`BTC` in `USD` → `BTC-USD`; the ticker `BTC` alone is an ETF on Yahoo); a short name → an index or a futures contract (`SPX` → `^GSPC`, `NDX`, `COMP`, `DJI`, `RUT`, `FTSE`, `DAX`, `STOXX50E`, `N225`, `MERV`, `BVSP`, `XAU` → `GC=F`, `XAG`, `XPT`, `WTI`, `BRENT`, `NATGAS`, `COPPER`); any other symbol → the same ticker (`AAPL`, `TLT`) | No capability change. The data keeps the symbol of the query, so the table shows `SPX`, not `^GSPC` (`^` and `=` are not necessary in the font) |
| Currency | The currency of the instrument (`meta.currency`) must be the currency of the query, else `not_supported`. A sub-unit such as `GBp` (pence) is not equal to `GBP` | The provider never converts a price and never shows a price in a wrong currency. "FTSE in USD" is an error, not a price in pounds with a dollar sign |
| Reference time | `regularMarketTime` (the last trade), not the clock of the Pi | AGENTS.md rule 13. The windows of a closed market end at its last trade. The "24h" change of a stock on Monday compares with the close of Friday |
| Price at a time | The close of the hourly bar that contains the time. A time with no bar takes the last bar before it. A bar with no close is left out | At most one bar (1 h) of difference. The history is flat where the market was closed |
| History | 24h: 24 steps; 7d: 56 steps; 30d: 120 steps; then the price. A window longer than the bars is left out | Equal steps in time, as for Coinbase. Closed hours repeat the last close |
| No recent-data limit | The provider does not refuse old bars | Unlike crypto, a market is closed at night and at weekends: a limit would show an error each night |
| Errors | 404, or `result: null` → `not_supported`. A response that is not the expected shape → `schema`. No price and no bar → `no_recent_data`. The provider never copies the text of the service (AGENTS.md rule 9) | |
| Quota | `perMinute: 30`; one request for each run | Yahoo states no limit. 30 lets a full watchlist and some tiles start together |
| Recordings | `pnpm record yahoo-finance` on 2026-12-08: SPX, EUR and XAU in USD | |

Notes:

- An index is in points. Yahoo gives the currency of its market, so `SPX` in `USD` shows "$7,257.08".
- A commodity is its front-month futures contract: near the spot price, not equal to it.
- A bond yield (for example `^TNX`) is not a price: there is no alias for it. A bond ETF (`TLT`, `AGG`) is a price in USD.
- **Argentine bonds (AL30) are not included.** Yahoo does not have them. tano rejected data912.com (a community service with no terms) and BYMA Open Data (empty outside trading hours) on 2026-12-08. A broker API (IOL, PPI, Primary) needs a credential, so it waits for the vault (ADR-0006).

### Table of prices from different providers [Proposed]

No new widget. The `watchlist` widget already takes one binding for each row, and the editor already selects a provider for each item. With `yahoo-finance`, a table of BTC (Coinbase), XAU, SPX and EUR (Yahoo Finance), all in USD, works. This was checked on 2026-12-08 with `pnpm dev:server` and the real services.

### `weather.current`: `hours` [Proposed, maintainer review]

An optional field: an addition, so older data and older providers stay valid, and the snapshot key does not change (the query does not change).

| Field | Type | Meaning |
|---|---|---|
| `hours` | optional, at most 48 items | The next hours from the current hour, in time order |
| `hours[].time` | ISO 8601 UTC | The start of the hour |
| `hours[].precipitationProbability` | optional, 0 to 100 | The chance of precipitation in the hour, in percent |
| `hours[].precipitation` | optional, 0 or more | The total precipitation of the hour: mm (metric) or inches (imperial) |

The description of `units` now also names the unit of the precipitation.

The `open-meteo` provider requests `hourly=precipitation_probability,precipitation`, `precipitation_unit` (`mm` or `inch`) and `forecast_hours=24`. Open-Meteo writes an hour as the local time of the place; the UTC time is that time minus `utc_offset_seconds`. An hour with no value stops the list (no gaps). A precipitation in a different unit than the query → `schema`. The request is still one request; the recordings were made again on 2026-12-08.

**Example hours at the current time** [Proposed, maintainer review]. The `full` example has fixed hours from 2026-12-04T12:00Z. A widget shows only the hours from the current hour, so on a later day the example gave no hours: "No hourly forecast" in `rain`, and the `forecast` layout in place of `overview`. The capability contract gets an optional `examples.atTime(example, now)` (an addition, as `forQuery`). `exampleFor(cap, variant, query, now?)` applies it when it gets a time. `weather.current` moves all `hours[].time` by the same amount, so the first hour is the hour that contains `now`; the chances and the amounts do not change. At 2026-12-04T12:00Z the example does not change, so the golden images do not change. The mock providers get `now` from the server clock (`Clock.wallNow()`), `pnpm render` gets `--now`, and the editor canvas gets `ctx.now`. `pnpm preview` still shows the examples as they are (its default time is the time of the example). The days of the example do not move: they show their weekdays, and no widget filters them by time.

### SDK additions [Proposed]

- `fmt.localDate(ctx, iso)`: the local date (`YYYY-MM-DD`) of a time in `ctx.timeZone`.
- `fmt.monthOfDate(ctx, localDate, { style, withYear })`: the month of a local date, with the year in the form of the locale ("December 2026", "diciembre de 2026").
- `PrecipitationChart`: one bar for each hour, the chance as the height, `accent`, and `negative` for a heavy hour (7.6 mm or 0.3 in in one hour, the limit of "heavy rain" of the American Meteorological Society). A base line in `muted`. Labels of the hours (12 px) at the first step of 1, 2, 3, 4, 6, 8 or 12 bars whose labels fit. Only boxes, no SVG. It is in the SDK because two widgets use it (`weather` and `rain`), and a widget must not import another widget.

### `calendar` widget [Proposed]

- One `time.clock` slot. "Today" is the local date of the time of the slot in `ctx.timeZone`, never `Date` or `ctx.now`.
- Three views (P-0001): `month` (the default: the month and the year, the names of the weekdays, the weeks of the month, today as a filled box in `accent`), `week` (the 7 days of the week of today), `day` (a calendar page: the weekday, the day in large digits, the month and the year), `icon` (a card with a band in `negative` with the short month in capitals, "DEC", over the day in large digits; for the smallest tiles).
- Config: `view`, `weekStart` (`monday`, the default, or `sunday`), `frame`.
- A view that does not fit with a 12 px text falls back: month → week → day. The day view leaves out the month, then the weekday, before the day gets small.
- With an unsynced clock, the tile shows `--` and no date.
- The time of the slot changes at each step, but the frame changes only at midnight. The coordinator does not present a frame that is equal to the frame on the panel (`lastPresented.hash`), so the panel refreshes one time in each day for the calendar.
- All the date arithmetic is on whole numbers of days (the `days_from_civil` and `civil_from_days` algorithms of H. Hinnant).
- Size: minimum 60 × 60 (for `icon`; the other views fall back to `day` in a small tile), default 320 × 240.

### `rain` widget [Proposed]

- One `weather.current` slot. It uses the `hours` of the data: a `rain` tile and a `weather` tile of the same place use the same snapshot, with no extra request.
- From the top: the label (the place; empty: the name of the widget), a summary line ("Rain now", "Rain from 16:00", "Low chance of rain", "No rain expected"), a detail line (the highest chance, the intensity of the wettest hour and its amount: "85% · Moderate, up to 3.2 mm/h"), and `PrecipitationChart`.
- Limits: an hour with a chance of at least 40 % is "likely" rain. Below 20 % and with less than 0.1 of precipitation: "No rain expected". Intensity: light below 2.5 mm/h (0.1 in/h), moderate below 7.6 mm/h (0.3 in/h), heavy at or above it.
- The hours start at the hour that contains `ctx.now`; with an unsynced clock, at the first hour of the data.
- Config: `label`, `hours` (6, 12 or 24; default 12), `hourCycle`, `frame`.
- Text is never cut: a low tile leaves out the chart, then the detail line, then the label.
- Data without `hours`: "No hourly forecast".
- Size: minimum 160 × 80, default 320 × 160.

### `weather` widget: `overview` layout [Proposed]

- From the top: the label (the name of the city), the current weather, "Rain, next 24 h · up to 85%" and `PrecipitationChart` of the next 24 hours, a rule, and the next 3 days.
- A low tile leaves out the days, then the rain (the `forecast` layout). Data without `hours` gives the `forecast` layout. With the default width (320 px) and the `rule` frame, the days show from a height of about 240 px; at the default height (160 px) the tile shows the current weather and the rain only.
- The name of the city stays the `label` of the config (ADR-0022). A name from the coordinates needs a geocoding service: that is a new host and a separate proposal.
- No version change: the config only gets a new value of `layout`, and an older config stays valid (the same rule as ADR-0024).

### Smaller clock [Proposed]

- The minimum size of `clock` goes from 160 × 90 to 100 × 60.
- In a small tile, each style leaves out the date (and the weekday) before the time gets smaller than 1.5 × the small text. The `calendar` style leaves out the month, then the time, then the weekday.

## Consequences

- Yahoo Finance can change or block the endpoint at any time. Then the rows of `yahoo-finance` show their last price as stale, then an error. A different provider can replace it with no change to the capability, the widgets or the dashboards (only the `providerId` of the bindings).
- A ticker in the fixed lists of currencies and crypto assets is read as the currency or the asset, never as a stock with the same ticker.
- The `full` example of `weather.current` has `hours`. The golden images of the existing layouts do not change.
- New golden images: `calendar`, `rain` and the `overview` case of `weather`. They need `pnpm golden:update` (Docker).
- The threat model gets the new host `query1.finance.yahoo.com`.

## Open questions

- Argentine bonds: which broker API, after the vault (ADR-0006)?
- Should a row of the table have its own label (for example "Gold" for `XAU`)? That is a change of the config of `watchlist`.
- Should the city name come from a geocoding service?
