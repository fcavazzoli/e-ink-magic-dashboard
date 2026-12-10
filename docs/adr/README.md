# Architecture decision records (ADR)

Record each architecture, security or hardware decision here before you implement it (RFP §18, §19.13).

## Statuses

- **Accepted**: tano, the RFP or the project rules confirm it. Implement it.
- **Proposed**: a reversible default that lets the work continue. You can implement it, but tano can change it.
- **Pending**: a data item or a definition is missing. **Do not implement it** until it changes to Accepted or Proposed. An ADR can be *Partly accepted*: implement the accepted part and do not implement the pending part.

To change a decision, make a new ADR that supersedes the old one. Mark the old ADR as "Superseded by ADR-XXXX".

## Index

| ADR | Topic | Status | RFP §18 |
|---|---|---|---|
| [0001](0001-monorepo-turborepo.md) | Monorepo with Turborepo, TypeScript, pnpm, Vitest and pinned dependencies | Accepted (Turborepo, project rule; scope `@magicdashboard`, tano, 2026-12-04) / Proposed (TypeScript, pnpm, Vitest, `allowBuilds`) | — |
| [0002](0002-package-structure.md) | Package structure | Superseded by [ADR-0011](0011-widgets-and-providers-as-plugins.md) (2026-12-04) | — |
| [0003](0003-render-engine-and-process.md) | Render engine and process versus module | Partly accepted (JSX with Satori, render per tile, contract). Proposed: default rasterizer (`@resvg/resvg-js` behind a port), PNG with `fast-png`, and benchmark thresholds. Pending: final choice after the benchmark on the Pi 2 at the end of Phase 1 (rasterizer and separate process) | 7 |
| [0004](0004-persistence-and-secrets.md) | SQLite (`better-sqlite3`), durability and encryption of secrets (Database part superseded on 2026-12-05: JSON files, card 1.14) | Proposed (the policy for backup and key recovery is still pending, RFP §18.15) | 15 (partial) |
| [0005](0005-refresh-coordinator.md) | Refresh coordinator, event bus and commands | Accepted (tano, 2026-12-04). Proposed: coalescing window, retries and backoff | 13 (partial) |
| [0006](0006-authentication-and-pairing.md) | Administration authentication, pairing and TLS on the LAN | Pending | 10, 11 |
| [0007](0007-onboarding-wifi.md) | Onboarding and Wi-Fi change, privileged helper | Pending | 3, 16 |
| [0008](0008-buttons-and-reset.md) | Button panel (optional), GPIO and reset semantics | Pending only for the reset semantics (and the button panel model and pins, when there are buttons). Accepted (tano, 2026-12-04): the buttons are optional hardware; the buttons emit commands; GPIO with `gpiomon` (libgpiod v2 CLI), with no native binding. Proposed: debounce 50 ms, long press 3 s, recovery file on the boot partition | 5, 12 |
| [0009](0009-e6-format-hat-e.md) | E6 format and HAT (E) driver | Proposed (we know the format from the code of the official driver). Validated on the real panel (2026-12-06): the format (cards 0.6 and 3.1) and the refresh time (2026-12-03). Pending only the validation of the colors (card 0.5). **Changed (2026-12-06):** the driver is the official Python driver through a helper, not `spi-device` ([ADR-0021](0021-hat-e-through-the-official-python-driver.md)) | 8 |
| [0010](0010-os-platform-and-node.md) | Raspberry Pi OS and Node version | Partly accepted (tano, 2026-12-04): **Raspberry Pi OS Trixie armhf** and **Node 22 LTS on the Pi 2**, with a plan before its EOL. Recorded in Phase 0: the board is a Pi 2 Model B Rev 1.1 (revision a21041, ARMv7, BCM2836), see [pinout.md](../hardware/pinout.md#hardware-to-record-in-phase-0). Pending: the exit before the EOL of Node 22 | 1, 6 |
| [0011](0011-widgets-and-providers-as-plugins.md) | Widgets and providers as plugins, SDK | Accepted (tano, 2026-12-04). Supersedes [ADR-0002](0002-package-structure.md). Includes the corrections from the [review by 10 reviewers](../review-2026-12-04.md). Proposed: generation of editor forms (`z.toJSONSchema` + rjsf) | — |
| [0012](0012-display-profile.md) | DisplayProfile: compatible families per display | Accepted (tano, 2026-12-04). Proposed: capabilities and diffBounds (ADR-0017) | — |
| [0013](0013-release-and-updates.md) | Release, update and rollback on the Pi | Proposed | — |
| [0014](0014-oauth-google-gmail.md) | Google OAuth for Gmail on a LAN device | Pending | — |
| [0015](0015-types-package-and-dependencies.md) | Types package, fonts, plugin-testing and dependency table | Accepted (tano, 2026-12-04) | — |
| [0016](0016-fonts-and-themes.md) | Fonts, emoji and theme values | Proposed | 14 (themes and fonts) |
| [0017](0017-prepare-partial-refresh.md) | Prepare the partial refresh without implementing it | Proposed | — |
| [0018](0018-phase-1-implementation-defaults.md) | Phase 1 implementation defaults | Proposed (row "CoinGecko without an API key" superseded by [ADR-0019](0019-price-provider-coinbase.md), 2026-12-06) | — |
| [0019](0019-price-provider-coinbase.md) | First price provider: Coinbase Exchange without an API key | Accepted (tano, 2026-12-06): Coinbase Exchange, no key, first `market.quote` provider. Proposed: implementation details of card 2.8 | — |
| [0020](0020-e-ink-hat-e-is-the-mvp-display.md) | The e-paper HAT (E) is the MVP display; the HDMI LCD MVP is dropped | Accepted (tano, 2026-12-06): the Waveshare 7.3" HAT (E) on the Pi 2 is the MVP display, no LCD MVP. Proposed: the order of the MVP path (0.2 → 0.4 + 0.7 → 0.8 → 3.2 → 3.4 → 3.3) and the changes to the plan cards (also the new card 3.4) | 2 (not necessary for the MVP) |
| [0021](0021-hat-e-through-the-official-python-driver.md) | The HAT (E) adapter runs the official Python driver through a helper | Accepted (tano, 2026-12-06): the Python helper (fallback of ADR-0009 item 4), not `spi-device`; `allowBuilds` stays `{}`. Proposed: the details of the helper, the adapter and the panel check (card 3.2) | — |
| [0022](0022-weather-provider-open-meteo.md) | Weather provider: Open-Meteo without an API key | Proposed (2026-12-07): Open-Meteo forecast API with no key, the location model (latitude and longitude), the quota and the weather codes (card 2.9). tano did not select the vendor yet. Open: attribution and non-commercial use (owner decisions) | 9 |
| [0023](0023-editor-grid-and-material-style.md) | Editor: a grid for the layout and a workspace style | Partly accepted (tano, 2026-12-07): a grid with fixed sizes in whole cells, no free move and no overlap. Proposed: 80 px cells (10 × 6), the rules only in the editor, a design-tool workspace in plain CSS (replaces the Material style), panel tiles with a top rule for `price`, `clock` and `weather` | 14 (composition) |
| [0024](0024-widget-layouts-frames-and-fine-grid.md) | Widget layouts, tile frames and a fine grid | Proposed (2026-12-07): layouts for `price`, `weather` and `clock`, border styles (`frameConfig` of the SDK), optional additions to `market.quote` (30d, history) and `weather.current` (days) that wait for the review of the maintainer, a third Coinbase call, a 20 px grid with dots (replaces the 80 px value of ADR-0023) and resize from each side | 14 (composition) |
| [0025](0025-watchlist-fear-greed-and-text-layout-check.md) | Watchlist, Fear & Greed index and a text layout check | Proposed (2026-12-07): the `watchlist` widget (a `many` slot of `market.quote`), "Add" and "Remove" for the items of a list slot in the editor, the new capability `market.sentiment` and the `alternative-me` provider (wait for the review of the maintainer), the `fear-greed` widget, more colorful weather icons (updates ADR-0022), the `text-layout` problem of the widget kit and an optional `width` for `StaleBadge` | 14 (composition) |
| [0026](0026-editor-pasteboard-and-drag-from-palette.md) | Editor pasteboard and drag from the widget palette | Proposed (2026-12-08): a pasteboard of 2400 × 1440 px around the panel frame, layouts with negative or off-panel coordinates (layout contract widened), only widgets fully on the panel are drawn and start a refresh, no overlap only on the panel (keeps ADR-0023), a widget palette with drag and drop | 14 (composition) |
| [0027](0027-calendar-markets-rain-and-smaller-clock.md) | Calendar, market prices from Yahoo Finance, rain and a smaller clock | Proposed (2026-12-08): the `yahoo-finance` provider for stocks, indexes, commodities and currencies (no key; symbol aliases; no AL30), an optional `hours` field of `weather.current` and hourly precipitation from `open-meteo` (wait for the review of the maintainer), `fmt.localDate`, `fmt.monthOfDate` and `PrecipitationChart` in the SDK, the `calendar` widget (month, week, day and icon views) and the `rain` widget, the `overview` layout of `weather`, a clock minimum of 100 × 60 | 14 (composition) |
| [0028](0028-news-headlines.md) | News headlines from providers without an API key | Proposed (2026-12-09): the `news.headlines` capability (region, topic, outlets, keywords), the `google-news`, `news-feeds` and `bluesky` providers (no key; terms accepted for personal use), `parseFeed` in the SDK, the `news` widget (one section for each feed with its top 1 to 5 headlines; list and titles layouts), the `optionLabels` and `input: 'tags'` meta keys of the editor (wait for the review of the maintainer) | — |
| [0029](0029-editor-selection-toolbar-and-dock.md) | Editor selection toolbar and canvas dock | Proposed (2026-12-09): a floating toolbar above the selected widget (picker menus with previews, short choice fields, duplicate, delete, all settings), a `duplicate` editor action, and a dock at the bottom of the canvas with the select and hand tools and the widgets (replaces the palette of ADR-0026) | — |
| [0030](0030-editor-shortcuts-and-one-click-actions.md) | Editor shortcuts and one-click actions | Proposed (2026-12-09): "Show on panel" on each dashboard card and in the editor ("Save and show" with unsaved changes; the existing command `dashboard.activate`), an optional name for a new dashboard, "Use real data and save", keyboard shortcuts (save, delete, duplicate, arrow moves), "Data" in the selection toolbar, and a `rename` editor action from the title | — |
| [0031](0031-redraw-rules-and-windowed-refresh.md) | Redraw rules of the widgets and the windowed refresh of the HAT (E) | Proposed (2026-12-09): an optional `redraw` rule for each widget (hold time, significant change; price and watchlist 1 %, news 30 min, weather and rain 10 min), a `time.clock` step of 2 min, and behind `hatEPartial` (default off, not tested on the panel) one window with command `0x83`, a refresh every 2 min and the fast frame rate for black-and-white windows; tano accepted the break of the 180 s minimum | — |

Reviews: [design patterns](../design-patterns.md), [10 reviewers](../review-2026-12-04.md).

## Pending decisions without an ADR yet

These decisions from RFP §18 do not block Phase 1. Open an ADR for each one when its phase starts:

| # | Topic | When it is necessary |
|---|---|---|
| 1 | Raspberry Pi Zero model (the original is not viable; see ADR-0010) | Phase 5 |
| 2 | Model, connection and resolution of the 7" LCD | Not necessary for the MVP: the HDMI LCD MVP is dropped (tano, 2026-12-06, [ADR-0020](0020-e-ink-hat-e-is-the-mvp-display.md)). Only if an LCD profile comes back after the MVP |
| 4 | 5 V power supply: current rating and stability | Phase 0, before you energize the HAT |
| 9 | Weather vendor, quota and location | Phase 2. **Update (2026-12-07):** [ADR-0022](0022-weather-provider-open-meteo.md) proposes Open-Meteo (status Proposed, not Accepted): the decision of tano is still necessary |
| 13 | Final polling and refresh intervals | Phase 2 (RFP §6.3 has proposed defaults) |
| 14 (rest) | Initial widget catalog and composition (themes and fonts: [ADR-0016](0016-fonts-and-themes.md)) | Phase 1 uses the `price` widget; defined in Phase 2. **Update (2026-12-07):** the composition is a grid ([ADR-0023](0023-editor-grid-and-material-style.md)); the widget catalog is still open |
| 15 | Export, backup and key recovery | Before you implement export/import |

## Template

```markdown
# ADR-XXXX — Title

- **Status:** Proposed | Accepted | Partly accepted | Pending | Superseded by ADR-YYYY
- **Date:** YYYY-MM-DD
- **Related:** RFP §…, INV-…

## Context
## Decision
## Consequences
## Open questions
```
