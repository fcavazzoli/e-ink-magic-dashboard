# ADR-0025 — Watchlist, Fear & Greed index and a text layout check

- **Status:** Proposed (2026-12-07). tano asked for the two widgets. The values and the designs below are proposals. The new capability `market.sentiment` and its source (alternative.me) wait for the review of the maintainer (AGENTS.md).
- **Date:** 2026-12-07
- **Related:** ADR-0011 (plugins, capabilities, `many` slots), ADR-0018 (SDK texts, editor), ADR-0019 (Coinbase), ADR-0022 (weather icons), ADR-0024 (layouts, frames, never-cut text), INV-019, INV-020

## Context

tano asked for these changes (2026-12-07):

- Fill the bottom of the home dashboard with more market data: a **watchlist table** and the **Fear & Greed index**.
- The weather icons are more colorful.
- Text on the panel is never cut. Before, a check in the browser did not find the text that Satori cuts, because the editor uses CSS `border-box` and Satori does not.

Before this ADR:

- The SDK, the core and the server already supported a `many` slot (a list of bindings, at most `max`). The editor showed the items of a list but had no way to add or remove one.
- No capability gave a sentiment index.
- The widget kit found missing glyphs and off-theme colors, but not cut text.

## Decision

### `watchlist` widget [Proposed]

- One `many` slot of `market.quote`, at most 8 items. No new capability, and the existing providers (Coinbase, the mocks) give the data.
- A header line with the label (empty: the name of the widget in the language of the device) and the window of the change.
- One row for each item, in the order of the bindings: the symbol, the price, the change of the window (▲/▼ in `positive`/`negative`) and a small chart of the `history` of the window (24h for the `1h` window).
- Config: `label`, `changeWindow` (default `24h`), `chart` (default `true`), `frame`.
- Each item reaches `render` in any state (ADR-0011). A row that is `loading`, `error` or `unbound` says so ("Loading…", "No data: error", "No provider"); it never shows the text of the error. When an item is `stale`, the tile shows `StaleBadge`.
- Text is never cut. When the tile is narrow, the widget leaves out the chart first (the chart has priority over a text larger than 70 % of the start size), then makes the text smaller (to 12 px), then leaves out the change. When the rows do not fit the height, the last row is "+N more". The rows share the free height, up to 2.8 lines each.
- Quota: 8 Coinbase quotes are 24 requests for each round, less than the `perMinute: 90` of ADR-0019. A quote of the same symbol and currency as a `price` tile uses the same snapshot.

### Editor: items of a list slot [Proposed]

- Each item of a `many` slot has a heading ("quotes 2") and a "Remove" button.
- An "Add quotes" button under the list adds an item, with a count ("4 of 8"). The button is disabled at `max`.
- A new item gets the provider of the last item (so a list stays on one provider), or the default provider of ADR-0018 for an empty list, and the example query of the capability.
- "Remove" can leave an empty list. The widget then shows its "unbound" tile. The server accepts a list of 0 to `max` items (core, `write.ts`).
- Undo and redo cover both actions.

### `market.sentiment` capability [Proposed, maintainer review]

| Field | Type | Meaning |
|---|---|---|
| `value` | whole number, 0 to 100 | The index now, from 0 (extreme fear) to 100 (extreme greed) |
| `band` | `extreme-fear`, `fear`, `neutral`, `greed`, `extreme-greed` | The band of the value as the service classifies it. Not the text of the service: the widget writes the band in the language of the device |
| `source` | text, 1 to 40 characters | The name of the service. Each widget of this capability shows it next to the value |
| `history` | optional, 2 to 60 whole numbers | The value of each day, oldest first. The last value is the value now |

The query is empty.

### `alternative-me` provider [Proposed, maintainer review]

| Item | Value | Reason |
|---|---|---|
| Service | `GET https://api.alternative.me/fng/?limit=30`, no API key | The "Crypto Fear & Greed Index", read on 2026-12-07 |
| Terms | `source` is always `alternative.me` | The terms of the service allow the use of the data, also commercial use, only with the source next to the data |
| Band | The classification text of the service ("Extreme Fear" … "Extreme Greed"). An unknown text: from the value (below 25, 47, 55, 76) | The limits are the values where the text of the service changes |
| History | The 30 days of the response, oldest first | One request gives the value and the history |
| Errors | A response that is not the expected shape gives `schema`. A text in `metadata.error` gives `upstream`. The provider never copies the text of the service (AGENTS.md rule 9) | |
| Quota | `perMinute: 10`; one request for each run | The service gives a new value once a day and states no rate limit |
| Recording | `pnpm record alternative-me` (2026-12-08) | |

### `fear-greed` widget [Proposed]

- One slot of `market.sentiment`. Freshness 1 h: the index changes once a day.
- Two layouts (P-0001): `gauge` (the default), a half circle in five bands with a needle at the value; `bar`, a horizontal bar in five bands with a mark at the value. A `gauge` tile that is too low for a gauge with a radius of at least 36 px is drawn as `bar`.
- Under the drawing: the value and the name of its band, then "Source: alternative.me" (Spanish: "Fuente: …"). The source shows in each layout, at each size and in each state.
- Colors: `negative` for the two fear bands, `warning` for neutral, `positive` for the two greed bands, with a gap between the bands. The text of the neutral band is `fg`, because yellow text on white is not readable on the HAT (E).
- Config: `label` (empty: the name of the index in the language of the device), `layout`, `frame`. A long label goes to 2 lines and a smaller size (to 12 px) before it is cut.
- Size: minimum 160 × 120, default 240 × 200.

### Weather icons [Proposed, updates ADR-0022]

All colors are theme tokens, so each one is a color of the HAT (E) panel:

- The sun: `warning` (yellow) with rays and an outline in `negative` (red).
- The moon: `warning` with an `accent` (blue) outline.
- A white cloud (`bg`) with an `accent` outline. The cloud behind in "cloudy" and the storm cloud are `muted` (gray, black on the panel) with an `fg` outline.
- Rain, drizzle and snow: `accent`. Fog: lines in `muted` and `accent`.
- The bolt: `warning` with a `negative` outline.

Each shape is inside the 64 × 64 view box. Before, the cloud of "partly cloudy" and "showers" touched the right edge and its outline was cut.

### Text layout check in the widget kit [Proposed]

- The renderer exports `findTextLayoutProblems(tree, size, fonts, theme)`. It runs Satori on the tree of a widget with a key on each element and reads the box of each text. A problem is one of:
  - `outside-tile`: the box of the text is not fully in the tile;
  - `clipped`: the box is outside an ancestor with `overflow: hidden`;
  - `squeezed`: the box is lower than one line of its text;
  - `ellipsis`: Satori shortens the text with "…" (a second pass measures the full width);
  - `overlap`: two texts, or a text and a drawing, cover each other.
- `testWidget` adds each problem as the kit problem `text-layout`, for each case of the kit (min, default and max sizes, `en-US` and `es-AR`).
- The check runs with Satori, so it finds what the panel shows, not what the browser shows.

### Other changes found by the check [Proposed]

- **`StaleBadge` width.** `StaleBadge` of the SDK takes an optional `width` (the width of the content). With it, the badge is one line of 16 px: when the text does not fit, it leaves out the date, then the time. Before, the Spanish text ("Desactualizado · 8 dic 2026 10:00 a. m.") went to 2 lines in a narrow tile and went out of the tile. Each widget gives its width. The option only adds: without it, the badge is as before.
- **`border-box`.** The state tiles of the SDK, `welcome` and `device-status` use `boxSizing: 'border-box'`, as the frames of ADR-0024.
- **`device-status`.** The text size is the largest (28 px to 12 px) at which the title and each one-line value fit the width, and all the rows fit the height. The name and the address of the editor wrap. The IP addresses that do not fit become "+N".
- **`weather` forecast.** When the weather now and the next days do not both fit at the text size of the frame, the widget tries smaller sizes, down to 12 px. In a low tile the weather now shows at least the icon and the temperature, and the days keep their place. A wide and low tile shows the weather now and the days side by side when the stacked days would get icons smaller than 24 px.

### Example data for a query [Proposed, maintainer review]

On the device, all the bindings of a dashboard were on the example (mock) providers. The panel showed "BTC US$ 97.250,50" in each price tile and in each watchlist row, also for ETH, SOL, OP and AERO. The example data did not tell that the bindings were wrong.

- **`examples.forQuery`.** A capability can declare an optional function `examples.forQuery(example, query)`. It gives the example for one query. It changes only the fields of the data that name what the query asks. It does not change a number. `exampleFor(capability, variant, query)` of `packages/capabilities` applies it. A query that does not validate gets the example as it is. This is an addition to the capability contract: a capability without the function stays valid and shows the same example for each query.
- **`market.quote`.** `forQuery` sets `symbol` and `currency` from the query. For an asset that is not the asset of the example (BTC), it removes the `icon` of the example. The price and the changes stay those of the example.
- **Users.** The mock providers of the SDK (`mock:<capability>`, `:minimal`, `:slow`) and the local states of the editor canvas use `exampleFor`, so the canvas and the panel show the same example data.
- **Not for weather.** A copy of each query field into the data would be wrong for `weather.current`: `units: imperial` would label the metric example numbers as °F. Thus each capability declares its function. `weather.current` declares none.

### Editor: data after a save [Proposed]

After a save, the editor requests `GET /api/dashboards/:id/data` again at once. Before, only the `dashboard.changed` message of the SSE stream made this request. On the Pi, the stream can connect after the save. The editor treats the first `state` message of a connection as the start of the page and requests only the failed paths again. The canvas then kept the answer of the old bindings and showed "Loading…" until a reload. The E2E test blocks the stream and checks that the data comes after a save without a reload.

## Consequences

- The home dashboard can show 8 quotes in one tile and the market sentiment, with no new API key.
- The Fear & Greed data depends on one free service with no stated rate limit and no service level. When it fails, the tile shows the stale badge or the error tile of the SDK.
- `market.sentiment` is a new capability: after the review, a change must only add.
- A widget that cuts text fails its kit test. The sweeps of 2026-12-07 (all frames, layouts, sizes in steps of 40 to 80 px, `en-US` and `es-AR`, long labels, large prices, stale data) found no problem in `price`, `weather`, `clock`, `device-status`, `watchlist` and `fear-greed`.
- The golden images of the stale cases and of the state tiles changed.

## Open questions

- Is alternative.me the source that the maintainer wants for `market.sentiment`? A different source is a different provider of the same capability.
- Does the watchlist need a column header row ("Price", "24h")? Now the window shows only in the header line.
- Should the `fear-greed` widget show the `history` (a small chart of 30 days) in a large tile?
