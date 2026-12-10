# ADR-0031 — Redraw rules of the widgets and the windowed refresh of the HAT (E)

- **Status:** Proposed (2026-12-09). tano asked for it and accepted that it breaks the 180 s minimum of AGENTS.md rule 5 and RFP §9.3. **The windowed refresh is not tested on the panel**: it is off by default (`hatEPartial: false`). The redraw rules apply to each profile.
- **Date:** 2026-12-09
- **Related:** INV-007, INV-008; AGENTS.md rules 5, 6, 12; [ADR-0005](0005-refresh-coordinator.md), [ADR-0009](0009-e6-format-hat-e.md), [ADR-0011](0011-widgets-and-providers-as-plugins.md), [ADR-0012](0012-display-profile.md), [ADR-0017](0017-prepare-partial-refresh.md); research: [partial-refresh plan](../research/2026-12-05-partial-refresh-plan.md), [option A revalidation](../research/2026-12-05-option-a-revalidation.md), [15 s clock options](../research/2026-12-05-15s-clock-options.md)

## Context

tano asked (2026-12-09):

- The panel updates every 2 min. tano knows that this breaks the 180 s rule and accepts it.
- Only the widgets whose output must change are updated:
  - the clock: each 2 min;
  - a price: only when it moved by 1 % or more;
  - the news: the content stays for 30 min (the provider has a limit);
  - the weather: only when the temperature, the rain or the forecast changes, and not more than one time in 10 min.
- Bonus: a widget that uses only one color (the clock is black) refreshes faster.
- Bonus 2: a table widget updates only the rows that changed.

The research of 2026-12-05 found:

- The partial-window command `0x83` works on this controller family. Pimoroni inky ships it for the 7.3" Spectra 6, and the ESPHome draft tested it on hardware.
- A window takes as long as a full refresh (about 18–26 s). Only the window flashes.
- The vendors give no support for it, and they say: a full refresh after 5 partial refreshes, at least 180 s between refreshes.

## Decision

### 1. Redraw rules (all profiles)

A widget can declare `redraw` in its definition (SDK, additive, optional):

- `holdMs`: after the tile changed on the panel, it keeps its pixels for at least this time.
- `significant(slot, shown, next)`: for one item of a slot (one row of a `many` slot), `true` when the new value must replace the value that the panel shows. Default: the values are different (the observation time is not compared). `movedBy(ratio, read)` is a helper for numbers.

The executor of the coordinator keeps, for each tile on the panel, the data that it drew, its pixels and the monotonic time of its last change. At each render, `decideRedraw` (pure, `core`) gives for each tile:

- `hold`: the tile is not drawn again (the renderer reuses its pixels), or
- `draw` with the data: each item takes the new value only when it is significant. Else it keeps the shown value, so a small change never moves pixels.

These cases draw all the new data: a forced refresh (manual or maintenance), an instance that changed (type, version, layout, config or bindings), a tile that the panel does not show yet (also after a restart), a new state of an item (for example `ok` to `stale`, so the stale badge shows), and a new number of items. The rules compare with the data **on the panel**: they change only after a successful present. Thus two moves of 0.6 % give a change at the second move.

The rules of the widgets:

| Widget | Rule |
|---|---|
| `price` | `significant`: the price moved by 1 % or more |
| `watchlist` | `significant` for each row: the price of the row moved by 1 % or more. Only those rows change (bonus 2) |
| `news` | `holdMs` 30 min |
| `weather`, `rain` | `holdMs` 10 min. Then only a change of the drawn pixels causes a refresh (a field that the tile does not show changes nothing) |
| `clock`, `calendar` | No rule: each new step of `time.clock` |

`time.clock` accepts a step of 2 min (additive, the default stays 5 min). For a clock every 2 min, the user sets the step of the clock binding to 2.

### 2. Windowed refresh on the HAT (E) (`hatEPartial: true`)

- **Profile `hatEPartial`:** `capabilities.partial = { alignX: 4, alignW: 4, maxWindows: 1, maxAreaRatio: 0.5, fastCodes: [black, white] }`.
- **Refresh policy `hatEPartialRefreshPolicy`:**
  - `minIntervalMs`: 90 s from the end of the last refresh. A refresh takes 20–30 s and the coalescing window is 10 s, so a clock step of 2 min gets one refresh in each step. A test checks 10 steps with a present of 30 s.
  - `maxPartialsBeforeFull`: 30.
  - `fullEveryMs`: 1 h.
  - `maintenanceEveryMs`: 24 h.
- **Executor:** after the render, it compares the RGB frame with the RGB frame on the panel (`diffBounds`). Then:
  - No change: it gives the hash of the panel, so the transition skips the refresh.
  - Else `planWindow` aligns the box to 4. A window larger than half of the screen is a full refresh.
  - The partial request has only the window bytes (`packWindow`).
  - The frame on the panel after a partial refresh is the old frame outside the window and the new frame inside it (`patchWindow`). Thus the dithering outside the window does not matter, and no tile-bounded dithering is necessary.
- **Transition:** `render.done` can carry a partial request. The transition uses it only when all of these are true:
  - the job is not forced;
  - `lastPresented` is valid;
  - `partialsSinceFull < maxPartialsBeforeFull`;
  - a full refresh occurred in this process less than `fullEveryMs` ago.

  Thus the first refresh after a start, a manual refresh and the refresh after a failure are full. `present.done` counts the partial refreshes and records the end of each full refresh.
- **Helper:** a new mode `present-window --window X,Y,W,H [--fast]`. It reads exactly `W*H/2` bytes. The sequence comes from the research, option A section 3.1:
  1. The driver init.
  2. `0x50 0xFF` (border floating).
  3. `0x83` with x0, x1 = x + w − 1, y0, y1 = y + h − 1, and `0x01`.
  4. `0x10` with only the window bytes (no prefix byte).
  5. `0x04`.
  6. `0x12 0x01` (the partial flag).
  7. `0x02 0x00`.
  8. `0x83` with zeros (the window is disabled).
  9. Deep sleep and PWR cut, on each path, as `present` does (INV-008 does not change).

  The driver files do not change. The BUSY guards apply.

### 3. One color, faster (bonus 1): only the fast frame rate

A refresh of this panel lasts as long as the longest waveform track, and the black and white tracks are the slowest (research: 15 s clock options). A refresh of "only the black pixels" is not possible with the stock waveforms. Custom waveforms (LUT) can damage the panel, so this ADR does not use them. The executor sets `fast` when each pixel of the window is black or white. The helper then writes `0x30 = 0x07` (the FAST frame rate). This makes colors paler, not black and white. The time gain is not measured.

## Consequences

- When `hatEPartial: false`, the full path does not change. The same bytes go to the helper.
- The redraw rules apply to each profile, so the panel refreshes less often. A small price move is not shown until it is 1 %. The editor preview shows the new data at once.
- AGENTS.md rule 5 and RFP §9.3 (180 s) are not true with `hatEPartial: true`. If tano accepts this ADR, they must change to "180 s for a full refresh profile; the windowed refresh uses the policy of ADR-0031".
- `RefreshPolicy` gets `fullEveryMs`. `PresentRequest` gets `{ mode: 'partial', region, bytes, fast }`. `DisplayCapabilities.partial` gets `maxAreaRatio` and `fastCodes`. All are additive. No persisted data changes, so no migration is necessary.
- The widget definitions (`price`, `watchlist`, `news`, `weather`, `rain`) get `redraw`. Their render output, versions and golden images do not change.
- The polling of the data does not change. A price is requested about every 13 min (`maxAgeMs` 15 min minus the margin), so a 1 % move can show up to about 13 min late. To check prices every 2 min, the freshness of the price widgets must change. That is a separate decision.
- Hardware risk: the research reports fading outside the window, with `0x12 0x00`. This ADR uses `0x12 0x01`. The vendors say a full refresh after 5 partial refreshes; this policy does up to 30 in one hour.

## Hardware check (tano, before `hatEPartial: true` stays on)

The steps are in [`docs/hardware/checklist.md`](../hardware/checklist.md), section "Windowed refresh (ADR-0031)". Record:

- the time from `present started` to `present done` for a window and for a full refresh;
- that only the window flashes;
- the edges of the window (inclusive end row, no shift of 2 pixels);
- photos of a white and a colored area outside the window after 1, 5, 10 and 30 partial refreshes, and after the hourly full refresh.

## Open questions

- Is the window sequence correct on this HAT (E)? Is a second BTST2 (`0x06 6F 1F 17 49`) or the AC-waveform step (`0x00 4F 6E`) necessary?
- Is 30 partial refreshes before a full refresh safe? The vendors say 5.
- Is one window enough? Tiles that change far apart (a clock at the top left and a price at the bottom right) give a large box, and a box larger than half of the screen gives a full refresh. A layout rule (the live widgets next to each other), or more than one window in one helper run (each about 20 s), are options.
- Do the prices need faster polling (a shorter `maxAgeMs`) for the 1 % rule to be useful?
