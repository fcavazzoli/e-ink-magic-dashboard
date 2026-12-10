# ADR-0017 — Prepare the partial refresh without an implementation

- **Status:** Proposed. [ADR-0031](0031-redraw-rules-and-windowed-refresh.md) (Proposed, 2026-12-09) implements the windowed refresh behind the setting `hatEPartial`, not tested on the panel.
- **Date:** 2026-12-04
- **Related:** RFP §2.2; INV-007, INV-008; AGENTS.md rule 12; [ADR-0005](0005-refresh-coordinator.md), [ADR-0009](0009-e6-format-hat-e.md), [ADR-0012](0012-display-profile.md)

## Context

tano asked (2026-12-04) for a design that thinks about a future partial refresh. AGENTS.md (rule 12) prohibits the assumption that the HAT (E) supports it. Research with primary sources (2026-12-04):

| Finding | Source | Confidence |
|---|---|---|
| The official HAT (E) drivers (`EPD_7in3e.c`, `epd7in3e.py`) do only a full refresh: 0x04 → 0x12 → 0x02, with no window, fast mode or LUT. | [waveshareteam/e-Paper](https://github.com/waveshareteam/e-Paper/tree/master/RaspberryPi_JetsonNano) | High (code) |
| GxEPD2 implements a **window** (command 0x83) for the sibling panel GDEP073E01 (same init as the HAT E). It uses the same refresh command: it is not faster. It requires x and w to be multiples of 4, and accepts one rectangle only for each refresh. | [GxEPD2](https://github.com/ZinggJM/GxEPD2) `GxEPD2_730c_GDEP073E01.cpp`, `GxEPD2_7C.h` | High (code); not tested on the HAT |
| A user reports that with partial refresh on a 7.3" Spectra 6, the white becomes blue with each partial refresh. | [Seeed forum](https://forum.seeedstudio.com/t/ee04-and-spectra-6-7-3-partial-refresh/295260) | Low (anecdote) |
| There is no known fast full-refresh mode for Spectra 6. A user measured a full refresh of ~19–20 s. | [Core Electronics forum](https://forum.core-electronics.com.au/t/7-3-6-color-epd-refresh-rate-ws-27875/23398) | Medium |
| On panels that have partial refresh (B/W 7.5" V2, Inkplate, esphome), the driver forces a full refresh after each N partial refreshes (10–30). | Waveshare drivers, Inkplate docs, esphome | High |

Conclusion: the HAT (E) **has no officially supported partial refresh**. There is a window command, not tested on this panel, with a report of color drift.

## Decision

Today, full refresh only. We do now the low-cost preparation (most of it also helps the full refresh). We postpone the rest:

1. **Profile capabilities:** `DisplayProfile.capabilities = { partial: false }`. A future shape such as `{ partial: { alignX: 4, alignW: 4, maxWindows: 1 } }` is additive.
2. **`present` receives an object:** `present({ mode: 'full', bytes })`. To add `{ mode: 'partial', region, bytes }` breaks nothing.
3. **The coordinator stores the last presented frame** (the `IndexedFrame` after dithering) with a `valid` flag. A failure of `present()` or a BUSY timeout marks it invalid: the next refresh is a full refresh.
4. **The system detects changes by a comparison of the final frame, not of the tiles.** Dithering occurs one time on the composed frame, and the error diffusion is not local: a tile that changes can change pixels outside its box. Today the coordinator decides "nothing changed" with a comparison of the hash of the final frame (this prevents unnecessary refreshes). `diffBounds(prev, next) → Rect | null` (in `display`, pure) is ready for the executor to give the window of the partial refresh. The tile boxes are only a hint.
5. **`refreshPolicy` with full-only values:** `maxPartialsBeforeFull: 0`, and no `minPartialIntervalMs`. The pure function `transition` chooses the mode, so you can test the decision with a fake clock.

Postponed (no second consumer, AGENTS.md):

- merge and align rectangles;
- waveforms (LUT) and temperature;
- split the region between the two controllers of the 13.3" panel;
- power levels between partial refreshes.

## Consequences

- To implement the partial refresh later, these items are necessary: an adapter that accepts `mode: 'partial'`, a profile with `capabilities.partial`, and new rules in `transition`. Contracts, renderer and widgets do not change.
- A change that relaxes the sleep after each refresh or the minimum of 180 s needs its own ADR.
- Phase 0 adds an **optional** test (card 0.10): the 0x83 command on the real HAT (E), with the 180 s respected. It measures time, color drift after 1, 3 and 5 partial refreshes, and ghosting. Nothing depends on it.

## Open questions

- Does the 0x83 command work on the HAT (E), and with which quality? Card 0.10 answers this.
- Datasheet of the controller (the IC is not identified with certainty).
