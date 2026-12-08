# ADR-0024 — Widget layouts, tile frames and a fine grid

- **Status:** Proposed (2026-12-07). tano asked for the result. The values and the designs below are proposals. The additions to the capabilities `market.quote` and `weather.current` wait for the review of the maintainer (AGENTS.md).
- **Date:** 2026-12-07
- **Related:** ADR-0011 (plugins, capabilities), ADR-0019 (Coinbase), ADR-0022 (Open-Meteo), ADR-0023 (grid, workspace style, panel tiles), INV-019

## Context

tano asked for these changes (2026-12-07):

- More settings for each widget, for example a border.
- Each widget shows more data and has more than one layout:
  - `weather`: a layout with the next 3 days, as the weather widget of a phone.
  - `price`: the change of the week and of the month, and a small chart.
  - `clock`: different forms, for example a digital clock, but not only that one.
- The grid of the editor looks like the canvas of Figma, with small dots in the background.
- The editor lets the user change the layout of a dashboard fully, and it looks good.

## Decision

### Capability additions [Proposed, maintainer review]

Each change only adds optional fields. Older data and older providers stay valid, so no new capability id is necessary (ADR-0011).

- `market.quote`:
  - `change['30d']`: the percent change of 30 days.
  - `history`: for each window (`24h`, `7d`, `30d`), 2 to 200 prices at equal steps, oldest first. The last value is the price now. The first value is the reference of the change of that window.
- `weather.current`:
  - `days`: the forecast of the next days, from tomorrow, at most 7 items in date order. Each item has the local date (`YYYY-MM-DD`), the condition, the high and the low.

### Providers [Proposed]

| Item | Value | Reason |
|---|---|---|
| Coinbase: third call | Call (C): candles of 6 h (granularity 21600). 300 candles are 75 days | It gives the 30d change and the 30d history. One call of 1 day candles gives a history of only 30 values |
| Coinbase: history steps | 24h: 48 steps of 30 min, from (A). 7d: 56 steps of 3 h, from (B). 30d: 120 steps of 6 h, from (C) | Each step is a whole number of candles of its call |
| Coinbase: missing start | A window whose oldest step has no candle has no history | A history with a gap at its start does not have equal steps |
| Coinbase: failure of (C) | As (B): the run keeps the price, and only the 30d window is missing | A retry would repeat (A) and use more quota |
| Coinbase: quota | `perMinute: 90` (it was 60) | One run is now 3 requests. 90 units are 30 runs in one minute, as before. 1.5 requests/s is much less than the public limit of 10 requests/s |
| Open-Meteo: days | `forecast_days: 4` and the daily `weather_code` and `time`. Index 0 is today, indexes 1 to 3 go to `days` | The same single request. A day with a missing value or an unknown weather code stops the list, so the list has no gap |

The recordings were made again with `pnpm record` on 2026-12-07.

### Tile frames [Proposed]

The SDK gives `frameConfig` and `tileFrame` (`packages/sdk/src/widget/frame.ts`). A widget adds `frame: frameConfig` to its config, and draws its content in the box that `tileFrame` gives. The styles:

- `rule` (the default): the 2 px rule on top of ADR-0023 "Panel tiles".

  **Correction (2026-12-07):** each frame box uses `boxSizing: 'border-box'`. Before, Satori made the box of a `rule` or `none` tile 2 × padding higher than the tile (the renderer puts the tree of a widget in a root box of its own), so the bottom of the content was cut on the panel, for example the high and the low of the weather. The editor did not show this, because its CSS uses `border-box`. Thus the golden images of `weather` (full, minimal, stale, forecast) and `clock` (digital, analog) changed.
- `outline`: a 2 px border, 5 px in from the edges of the tile. Thus two tiles side by side keep a gap.
- `rounded`: as `outline`, with round corners.
- `inverted`: a card in `fg` with the content in `bg`. `muted` and `accent` become the new `fg`, because the HAT (E) theme has no gray and blue on black is hard to read.
- `none`: only the padding.

All the lines are solid theme colors of at least 2 px, so the HAT (E) panel shows them with no dithering.

### Widget layouts [Proposed]

Each layout is one function of the same props, selected from a map by the config value (P-0001). The default of each new field is the earlier look, so a saved dashboard does not change.

| Widget | Config field | Values |
|---|---|---|
| `price` | `layout` | `simple` (default): the price and one change. `chart`: the price, the change on the right of the header, and a line chart of the history of the window, with a dashed line at its first price. `changes`: the price and one line for each window of the data |
| `price` | `changeWindow` | Adds `30d`. The chart of the `1h` window uses the 24h history |
| `weather` | `layout` | `current` (default). `forecast`: the weather now, and a column for each of the next 3 days. `days`: one row for today and each next day, with a bar from the low to the high on one scale for all the rows |
| `clock` | `style` | `classic` (default). `digital`: drawn seven-segment digits (no font is necessary). `analog`: a drawn clock face with two hands and the date. `calendar`: the weekday, the day of the month, the month and the time. `minimal`: only the time and the date |
| `clock` | `hourCycle` | `auto` (default: the form of the locale), `12h`, `24h` |

A layout that needs data that is missing (no history, no days) or that does not fit the tile draws the default layout.

The SDK `fmt` adds `clockParts`, `dayOfMonth`, `month` and `weekdayOfDate` (the weekday of a local date, which does not change with the time zone), and an `hourCycle` option for `time`.

The widget versions stay at 1. Each change only adds a config field with a default, so each saved config parses with no migration. The renderer and the editor parse the config before they draw. New golden cases show the new layouts. A text that does not fit is never cut: the clock writes the short month and weekday, the `changes` layout of `price` leaves out a window that does not fit one line, and the weather puts a long condition under the temperature (at most 2 lines) and writes the high and the low as `▲25° ▼14°` when the words do not fit.

### Editor [Proposed]

- **Grid of 20 px.** The canvas has 40 × 24 cells of 20 × 20 px. This value replaces the 80 px cells of ADR-0023. The accepted rules of ADR-0023 do not change: whole cells, no free move, no overlap. 20 divides 80, so each layout on the 80 px grid is also on the 20 px grid, and no migration is necessary.
- **Dots.** The canvas shows a small gray dot on each corner of a cell, under the widgets, so the free space shows where a widget can go. During a drag, blue dots also show over the widgets. The stage around the canvas is plain gray, as in Figma.
- **Resize from each side.** The selected widget has a handle on each corner and an invisible strip on each edge. Each handle moves only its own side; the opposite side stays. Each handle is a button that also works with the keyboard.
- **Exact values.** The inspector shows X, Y, W and H in px, with a step of 20 px.
- **Forms.** Each config field has a title (`Layout`, `Border`, `Change window`). A list of at most 5 choices shows as a segmented control (radio buttons), not as a select.

## Consequences

- One Coinbase run makes 3 requests, not 2.
- The editor saves all the fields of a config (with their defaults) when the user changes a field, for example `{ layout: 'simple', changeWindow: '7d', frame: 'rule' }`.
- The E2E tests use px fields and the edge handles.

## Open questions

- Does the maintainer accept the capability additions? If not, the layouts that use `history` and `days` draw the default layout.
- Do the dots also go on the stage around the canvas (as in FigJam), or only on the canvas?
- Does the editor need a zoom? A 20 px cell is small on a small screen.
