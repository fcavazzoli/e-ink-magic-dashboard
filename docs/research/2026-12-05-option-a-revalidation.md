# Option A (changed tiles, one window, stock waveform): revalidation

- **Status:** Research. tano chose option A (2026-12-05). This document checks it against vendor documents and other projects, and gives the corrected design. The project rules still apply: a refresh every minute needs an ADR (AGENTS.md rule 5) and a hardware test.
- **Date:** 2026-12-05
- **Option A:** each minute, find the widget tiles that changed, take one bounding window (x and width multiples of 4), and refresh only that window with the panel's own (OTP) waveform, command `0x83`. Unchanged tiles inside the window get the same pixels again. A full refresh runs after N partials.
- **Related:** [partial-refresh plan](2026-12-05-partial-refresh-plan.md), [15 s clock options](2026-12-05-15s-clock-options.md), [ADR-0017](../adr/0017-prepare-partial-refresh.md).

Confidence: **H** = document or code read; **M** = maintainer or vendor statement, or a test on one unit; **L** = user report. *Verified* = read in this session from the primary source.

## 1. Result

**Option A is valid, with corrections.** Three independent projects run a `0x83` window on this panel family on real hardware, and one of them merges the changes into one window, as A does. No vendor document supports a windowed refresh on this panel. The vendor limits (full refresh after 5 partials, 180 s) are stricter than a one-minute cadence. Two reports show fading outside the window. Both used `0x12 00`; we will use `0x12 01` and test both.

## 2. Evidence

### 2.1 Confirms A

| Fact | Source | Conf. |
|---|---|---|
| `0x83` window works on GDEP073E01 hardware (Seeed reTerminal E1002). Only the window refreshes. *Verified.* | [ESPHome PR #20944](https://github.com/esphome/esphome/pull/20944) (draft, tested on hardware) | M |
| Pimoroni ships `set_region()` for the 7.3" Spectra 6, tested on the three panel sizes. *Verified.* | [pimoroni/inky PR #304](https://github.com/pimoroni/inky/pull/304), `inky_e673.py` | H (code), M |
| A 13.3" Spectra 6 component detects the changed rectangle and merges the changes into **one region**, as A does. "Partial refresh does not shorten the panel's refresh cycle"; only the changed region updates. *Verified.* | [DennisKuhn/esphome-epaper-spectra6-133](https://github.com/DennisKuhn/esphome-epaper-spectra6-133) README | M |
| The Good Display sample worked "out of the box" on four panel revisions. | [GxEPD2 discussion #161](https://github.com/ZinggJM/GxEPD2/discussions/161) | L |
| x and width snap to multiples of 4 in all four implementations (inky, GxEPD2, ESPHome PR, Inkplate). | code | H |
| A full refresh at least every 24 h (Waveshare, Good Display), and a periodic full refresh after partials (all projects). *Verified (Waveshare, Good Display).* | [Waveshare manual (archive)](https://web.archive.org/web/2025/https://www.waveshare.com/wiki/7.3inch_e-Paper_HAT_(E)_Manual), [Good Display guidelines (archive)](https://web.archive.org/web/2026/https://www.good-display.com/news/80.html) | H |
| Sleep or power off after each refresh, and initialize again after deep sleep. inky resets and initializes before every update, also for a window. | Waveshare manual, inky | H |

### 2.2 Refines A

| Fact | Source | Conf. |
|---|---|---|
| **A window takes as long as a full refresh**: "~26 s" on the E1002; about 18 s core on a 7.3" Inky (BUSY pin); 19–20 s on a Waveshare 7.3" E6. A saves the full-screen flash, not time. *Verified.* | ESPHome PR #20944; [Pimoroni forum](https://forums.pimoroni.com/t/inky-impression-2025-edition-took-twice-the-time-to-refresh/28016); Core Electronics | M / L |
| BUSY timeout: 40 s (inky raised it from 32 s "in a cold room"). | inky 2.7.1 | H |
| **Window end row is inclusive** (`y + h − 1`), and **there is no prefix byte** after `0x10`. The Good Display sample's extra `00` byte "shifts the pixel stream by one byte (2 pixels)"; the no-prefix sequence was verified on hardware. GxEPD2's `y + h` is the outlier. *Verified.* | ESPHome PR #20944 (A/B table), inky | M |
| Border floating (`0x50 FF`) during a window refresh, so the border does not flash. | inky commit `72b4775`, ESPHome PR, GxEPD2 | H |
| **The DRF byte:** inky sends `0x12 01` for a window on the 7.3" and 13.3", and `0x00` on the 4.0" with the comment "this panel doesn't drift outside the window". The datasheet shows `12h` with `01h`. The two drift reports used `0x00`. *Verified.* | inky `inky_e673.py`, `inky_e640.py`; GDEP073E01 datasheet | H (code), M (inference) |
| **Fade outside the window**: "Pixels outside the refreshed window fade or ghost unless they are refreshed", and "a color region needs several partials to settle after a full refresh". This was with `0x12 00`. *Verified.* | ESPHome PR #20944 | M |
| On a different panel class (2.9" BWRY), black outside the window faded +3.5 L* after 20 window updates when the supply was cut after each update. One stock refresh restored it. *Verified.* | [epaper-lut-research](https://github.com/jonasniesner/epaper-lut-research) `docs/partial-modes.md` | M (other panel) |
| **Partials before a full refresh:** vendors say 5 ("After every 5 partial updates, perform a full update to prevent ghosting", Good Display; "clear the screen after 5 rounds", Waveshare FAQ). Pimoroni's clock does up to 59 per hour. *Verified (Good Display).* | Good Display guidelines; Waveshare FAQ; inky `clock.py` | H / M |
| Pimoroni's `system_stats.py` refreshes **one tile per minute**, each in its own window, and does not merge tiles. This is an alternative to the merged window. | inky examples (via agent) | H |
| Faster PLL (`FAST`/`MEDIUM`) gives shorter refreshes, with paler colours ("especially blue and green"). Pimoroni uses it for partials and does a `NORMAL` full refresh every hour. | inky | H |
| Cold: a refresh "may cause color cast" at low temperature; multi-colour panels "cannot operate at sub-zero temperatures". | Waveshare manual, Good Display guidelines | H |

### 2.3 Against A, or not supported

| Fact | Source | Conf. |
|---|---|---|
| No vendor document describes `0x83` on this panel. Waveshare's own `DisplayPart` is a full refresh with white padding, not a hardware window. | Waveshare `EPD_7in3e.c` | H |
| Waveshare's product table shows no partial refresh for the 7.3" (E). The 180 s rule exempts only "products that support the partial refresh function". *Verified.* | Waveshare manual and product page (archive) | H |
| Good Display: "Allow at least 180-second interval after completing a set of display updates". An older article lists partial update for B/W only. *Verified (first quote).* | Good Display guidelines | H |
| One user: on a 7.3" Spectra 6, white fades to blue "with each partial refresh"; "not even one" is usable (GxEPD2 or Good Display code, thus `0x12 00`). | [Seeed forum](https://forum.seeedstudio.com/t/ee04-and-spectra-6-7-3-partial-refresh/295260) | L |
| No source measures what happens to unchanged pixels that are written again inside the window. "Several partials to settle" and "colour drift inside the refreshed region" are the nearest reports. | ESPHome PR, DennisKuhn README | M |

## 3. Corrected option A

### 3.1 Sequence for one window update (to confirm on our HAT)

1. PWR on, reset, Waveshare init (the project already requires init after deep sleep).
2. `0x50 FF` (border floating).
3. `0x83 x0H x0L x1H x1L y0H y0L y1H y1L 01`: x0 = x & ~3, x1 = (x + w − 1) | 3, y1 = y + h − 1 (inclusive).
4. `0x10` + the window bytes only, row by row, 2 pixels per byte, high nibble first, **no prefix byte**.
5. `0x04` (PON), BUSY.
6. `0x12 01` (partial flag). BUSY with a 40 s timeout.
7. `0x02 00` (POF; a bare `0x02` is ignored on this controller, per epaper-lut-research).
8. `0x83 00 00 00 00 00 00 00 00 00` (window disabled).
9. `0x07 A5` (deep sleep), then PWR cut (INV-008).

Open: inky also sends a second BTST2 (`0x06 6F 1F 17 49`) after PON, and `0x00 4F 6E` after POF for "AC waveform" panels. Test with and without.

### 3.2 Policy

- **Change detection per tile.** Render the full frame, apply the colour conversion with a **tile-bounded dither**, and compare each tile with the last presented frame. Then a changed widget changes only pixels in its own tile.
- **Window = bounding box of the changed tiles**, aligned to 4. If the box covers more than about 50 % of the screen, do a full refresh.
- **Layout rule:** put the widgets that change every minute (prices, clock) next to each other, so their box does not include slow widgets.
- **Full refresh** (NORMAL speed): after **5** partials (vendor value; raise it only if the test shows no drift), every hour, every 24 h, after any failed refresh, and after a restart.
- **Cadence:** at most one window update per minute. Coalesce all data changes of that minute. Round displayed values (for example BTC to 10 USD) so that a refresh happens only when the number on screen changes.
- **Speed:** start at NORMAL. Test MEDIUM for partials (shorter, paler colours).
- **Cold:** no partials below about 10 °C (to confirm; the Pi has no ambient sensor, the controller has one).

### 3.3 Hardware test (stage B of the plan, updated)

Each step ≥ 180 s apart, unless tano approves a shorter interval for a step.

1. Baseline: 3 full refreshes; BUSY time and room temperature.
2. One window (two adjacent tiles), `0x12 01`. Check: only the window flashes; the outside stays the same; window edges correct (inclusive end, no prefix byte). BUSY time.
3. Repeat after deep sleep and PWR cut (the project's cycle).
4. **Drift, `0x12 01`:** 10 window updates in the same box with changing prices; photos after 1, 5, 10 of (a) the changed tile, (b) an unchanged tile inside the box, (c) a white area and a dark area outside the box. Then a full refresh, and check recovery.
5. **Drift, `0x12 00`:** the same 10 updates, then a full refresh. This tells if the DRF byte is the cause of the reported fading.
6. Speed: window at NORMAL and MEDIUM; BUSY time and colour.
7. If 4 is clean: 20 updates at 60 s (needs tano's approval; outside vendor guidance), full refresh every 5 vs every 10.

Result: the value of N, the speed, and the go or no-go for an ADR "partial refresh cadence on the HAT (E)".

## 4. Changes to the earlier plan

- Use 5 (not 10) as the starting value of `maxPartialsBeforeFull`.
- Use an inclusive end row and no prefix byte (the open question Q4 has a likely answer).
- Add the outside-window fade check to the test (new risk).
- Use a 40 s BUSY timeout for windows too.
- Keep the merged window (A). Pimoroni's one-tile-per-minute method is the fallback if the merged box is too large.

## 5. Sources not read

- The current GDEP073E01 specification and the Good Display ESP32 samples (the CDN refused the download).
- The E Ink EL073TF1 datasheet (behind a form with personal data).
