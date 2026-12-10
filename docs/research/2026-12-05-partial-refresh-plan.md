# Partial refresh on the HAT (E): research and plan

- **Status:** Research and proposal. This document decides nothing. The decisions are in the ADRs, and the ADR changes below are proposals for tano.
- **Date:** 2026-12-05
- **Request (tano):** "reverse engineer the Waveshare 7.3" HAT E, Spectra 6 and come up with a plan on how to do partial re-rendering … update the part of the image that has changed and not the entire frame … refresh every minute … smooth".
- **Related:** [ADR-0005](../adr/0005-refresh-coordinator.md), [ADR-0009](../adr/0009-e6-format-hat-e.md), [ADR-0012](../adr/0012-display-profile.md), [ADR-0017](../adr/0017-prepare-partial-refresh.md), [plan card 0.10](../plan.md), AGENTS.md rules 5 and 12.

## 1. Short answer

1. **A windowed (partial) refresh on this controller is real.** It is not documented by Waveshare, but two maintained drivers implement it, and one ships it for the 7.3" Spectra 6 (Pimoroni `inky` 2.7.0, 2026-11-23). The command is `0x83` (partial window). We read the code (confidence H). Nobody has tested it on the Waveshare HAT (E).
2. **A windowed refresh is not fast.** It uses the same refresh waveform as a full refresh. Expect the window to flash for about 12–20 s (longer when cold). The rest of the screen stays still. "Smooth" here means "only a small box flashes", not "no flash".
3. **A refresh every 60 s breaks an accepted rule.** AGENTS.md rule 5, RFP §9.3 and ADR-0005 fix a minimum of 180 s between refreshes, with sleep after each refresh. Waveshare gives the same 180 s. Pimoroni's example does a partial every 60 s, but no source gives lifetime data. Thus a 60 s cadence needs hardware validation and its own ADR. The plan below puts it behind a decision gate.
4. **The software side is mostly ready.** ADR-0017 already prepared `capabilities.partial`, `PresentRequest` with a mode, `maxPartialsBeforeFull` and `diffBounds`. The missing parts are: the adapter sequence, the policy rules in `transition`, a dither that stays inside the changed box, and layout guidance (one window per refresh).

## 2. What we know (reverse engineering)

Confidence: **H** = we read it in code or an official file; **M** = vendor statement; **L** = anecdote. Items marked *verified* were read in this session from the primary source, not only from a research agent.

### 2.1 The controller and its commands

| Fact | Source | Conf. |
|---|---|---|
| The HAT (E) init (Waveshare), GxEPD2 and Pimoroni `inky_e673` use the same command set. **These bytes are the same in the three drivers:** `AA 49 55 20 08 09 18`, `01 3F`, `00 5F 69`, `03 00 54 00 44`, `05 40 1F 1F 2C`, `08 6F 1F 1F 22`, `60 02 00`, `61 03 20 01 E0`, `E3 2F`. **These bytes are different:** PLL `30`: Waveshare `03`, GxEPD2 `08`, inky `08`/`04`/`07` (speed). BTST2 `06`: Waveshare and GxEPD2 `6F 1F 17 49` in the init; inky `6F 1F 17 17` in the init and `6F 1F 17 49` after PON. VCOM: Waveshare and GxEPD2 `84 01`; inky `82 01`. CDI `50`: Waveshare and GxEPD2 `3F`; inky `(border << 5) \| 1F`. It is the same controller family. *Verified (the three files compared in this session).* | [`epd7in3e.py`](https://github.com/waveshareteam/e-Paper/blob/master/RaspberryPi_JetsonNano/python/lib/waveshare_epd/epd7in3e.py), [GxEPD2 `GxEPD2_730c_GDEP073E01.cpp`](https://github.com/ZinggJM/GxEPD2/blob/master/src/epd7c/GxEPD2_730c_GDEP073E01.cpp), [`inky_e673.py`](https://github.com/pimoroni/inky/blob/main/inky/inky_e673.py) | H |
| Controller IC name: not known. GxEPD2 writes "Controller: unknown". The Good Display page says "NC" (its "UC8279d, 0.4 s partial" block is template text from another product). The register names follow the UltraChip UC81xx convention (PSR, PWR, PON, DTM, DRF, PLL, CDI, TRES, PTLW). E Ink calls the panel **ED2208-GCA (EL073TF1)**; Zephyr uses this name for its driver. | GxEPD2, [Good Display](https://www.good-display.com/product/533.html), Zephyr | H (names), unknown (IC) |
| The GDEP073E01 datasheet v1.0 lists only 5 commands: `02` POF, `04` PON, `07 A5` deep sleep, `10` DTM, and `12` DRF **with data `01h`**. No LUT, temperature or window command is documented. *Verified.* | [GDEP073E01 datasheet](https://laskakit.cz/user/related_files/gdep073e01-1-0.pdf) p. 9–10 | H |
| `0x83` is not in the datasheet. Good Display published it in a sample "full update within a specified area" (January 2025). GxEPD2's author says other 6/7-colour controllers ignore `0x83`. | Good Display sample `ESP32-GDEP073E01 - 局刷.7z`, [GxEPD2 discussion 161](https://github.com/ZinggJM/GxEPD2/discussions/161) | H (sample), M (statement) |
| `0x13` is IPC, not a second data RAM. | Good Display `EPD_init_fast`, Zephyr | H |
| `0x83` (PTLW) sets a window: `x0 hi, x0 lo, x1 hi, x1 lo, y0 hi, y0 lo, y1 hi, y1 lo, enable`. Enable = `0x01`, disable = `0x00`. *Verified.* | inky (`EL673_PTLW`), GxEPD2 (`_setPartialRamArea`) | H |
| The window also limits the RAM write: after `0x83`, `0x10` (DTM) receives **only the window bytes** (row by row, 2 pixels per byte). The whole 192 KB frame is not necessary. *Verified.* | GxEPD2 `writeNativePart`, inky `_update_region` | H |
| x must be a multiple of 4 and the width a multiple of 4 (inky: `c0 & ~3`, `c1 \| 3`; GxEPD2: "required by Spectra6 controller"). y has no alignment. *Verified.* | inky, GxEPD2 `GxEPD2_7C.h` | H (code), M (hardware reason) |
| The drivers do not agree on the window end. inky: inclusive `y1`, no extra byte. GxEPD2: `y + h` ("controller issue (one more)"), no extra byte. Good Display sample: inclusive end, plus one extra `00` byte after `0x10` ("DDX=1"). *Verified for inky and GxEPD2.* | inky, GxEPD2, Good Display sample | H (conflict) |
| Windowed refresh sequence in inky (shipped, "tested on all three panels"): reset + full init → `0x50 FF` (border floating) → `0x83 window, 01` → `0x10 window bytes` → `0x04` PON → `0x06 6F 1F 17 49` (second BTST2) → `0x12 01` (DRF, **partial flag**) → BUSY (timeout 40 s) → `0x02 00` POF → `0x00 4F 6E` (PSR) → `0x83 00…00, 00` (window disabled). *Verified.* | inky `_update` | H (code), M (works) |
| GxEPD2 sends `0x12 00` (no partial flag) with the window, and does not disable the window after the refresh. *Verified.* | GxEPD2 `refresh(x,y,w,h)` | H |
| The only report of "white fades to blue with each partial" used GxEPD2 and the Good Display sample. Both send `0x12 00` with the window. Pimoroni sends `0x12 01` on the 7.3" and the 13.3", but `0x00` on the 4.0" with the comment "this panel doesn't drift outside the window". The datasheet shows `0x12` with `01h`. Thus the likely cause of the drift is `0x12 00` on the 7.3". This is a **strong hypothesis**, not a test result. *Verified (code and datasheet).* | [Seeed forum](https://forum.seeedstudio.com/t/ee04-and-spectra-6-7-3-partial-refresh/295260) (L), [`inky_e640.py`](https://github.com/pimoroni/inky/blob/main/inky/inky_e640.py) (H), datasheet (H) | M |
| Good Display has a second init, `EPD_init_fast` (`01 3F 00 32 2A 0E 2A`, `06 6F 1F 16 25`, `13 00 04`, `30 02`, `41 00`, `82 1E`, `86 00`, `E0 00`, `E6 00`). Zephyr uses it as its default. One user found no speed gain with a "fast" init (sequence not known). | Good Display `ESP32-GDEP073E01.zip`, Zephyr (H); Core Electronics (L) | H (bytes), L (effect) |
| `0x30` (PLL, frame rate) changes the refresh speed (inky): `0x08` normal (dynamic), `0x04` 75 Hz, `0x07` 120 Hz. Waveshare uses `0x03`, which no source explains. Faster = "less colour saturation, especially blue and green". *Verified.* | inky `NORMAL/MEDIUM/FAST` | H (code), M (effect) |
| inky writes `0x00 4F 6E` after power off for "new AC waveform panels" (2026-04-13). The Waveshare driver does not do this. We do not know if the HAT (E) has the new panel. *Verified.* | inky commit `2ef957e` | H |
| No driver for this panel writes a custom LUT or forces a temperature (`0xE0`/`0xE5`). The forced-temperature trick exists only on B/W UC8179 panels. | GxEPD2 GDEY075T7, research agent | H |
| The panel RAM is one buffer (`0x10` only). There is no "old data" buffer (`0x13`) as on the B/W 7.5" V2. The Spectra 6 waveform drives each pixel to its target color with no knowledge of the previous image. | drivers above | H (one buffer), inference (waveform) |

### 2.2 Experience and limits

| Fact | Source | Conf. |
|---|---|---|
| Pimoroni's `clock.py` updates the time box every minute at `FAST` and does a full refresh at `NORMAL` at start and every hour "to keep the colours fresh". A comment says the refresh can "run into" the next minute. *Verified.* | [`examples/spectra6/clock.py`](https://github.com/pimoroni/inky/blob/main/examples/spectra6/clock.py) | H (code), M (works) |
| Measured full refresh: ~19–20 s (Waveshare 7.3" E6), ~18 s (Pimoroni 7.3"), ~17 s (Seeed E1002). Marketing says 12 s. | Core Electronics, Pimoroni, CNX forums | L–M |
| In a cold room the 7.3" refresh can take more than 32 s (inky raised the timeout to 40 s, 2026-11-30). *Verified.* | inky commit `5472576` | H |
| Waveshare: at least 180 s between refreshes on colour panels; frequent refreshes "accelerate display aging"; after 5–10 partials, do a full refresh; one refresh at least every 24 h. | [Waveshare docs](https://docs.waveshare.com/ESP32-Peripheral-Tutorials/Display/E-Paper), wiki snippets | M |
| Soldered (13.3" Spectra 6): partial "Sparkle" updates work with 6 colours; "perform a full refresh periodically to prevent display degradation", no interval given. | Soldered Inkplate example | M |
| Ghosting after months of a refresh every 10 min on an Inky Frame 7.3 (probably ACeP). Fix: clear and draw (two refreshes). | Pimoroni forum | L |
| No source gives a cycle life, or a statement about DC balance or damage from partial refresh on Spectra 6. | — | — |

### 2.3 What we do not know (the experiment must answer it)

- Q1. Does `0x83` work on the HAT (E), and does the area outside the window stay unchanged?
- Q2. How long is a windowed refresh at `NORMAL`, `MEDIUM` and `FAST`? Does the time change with the window size?
- Q3. Colour drift: what does a white and a coloured box look like after 1, 5 and 10 partials (stage B), and after 30 and 59 partials (stage D)? Does the partial flag (`0x12 01`) and the window disable prevent the "blue" drift?
- Q4. Which window end is correct (inclusive `y1`, `y + h`, or the extra `00` byte of the Good Display sample)?
- Q4b. Does `EPD_init_fast` or the PLL speed (`0x30` = `04`/`07`) make a refresh shorter, and how much colour does it cost?
- Q5. **Does a windowed refresh work after deep sleep and a PWR cut?** INV-008 requires sleep after each refresh, and the HAT (E) adapter cuts PWR. Then the controller RAM is lost. Hypothesis: this is not a problem, because the refresh drives only the window, and we send all window bytes again. inky resets and initializes again before each update, which supports this. Not verified with a PWR cut.
- Q6. Does the HAT (E) need the "AC waveform" step (`0x00 4F 6E` after power off)?
- Q7. Does a series of partials make the panel or the HAT warm? Is there visible damage after a long run?

## 3. Time budget for one update

| Step | Estimate | Note |
|---|---|---|
| PWR on, reset, init, PON | ~0.3–0.5 s | from the driver delays |
| Transfer | ~0.05 s for a 200×80 box (8 KB); ~0.5 s for the full frame (192 KB) | SPI at 4 MHz, in 4 KB chunks |
| Refresh (BUSY) | **~12–20 s** at `NORMAL`; `FAST` shorter (not measured); >32 s when cold | Q2 |
| POF, deep sleep, PWR cut | ~2.2 s | the official driver waits 2 s after `0x07 A5` |
| **Total** | **~15–23 s** | |

With a 60 s cadence, the window flashes for about **25–40 % of each minute**. At 180 s, for about 10 %. This number is the honest answer to "smooth".

## 4. The plan

The plan has five stages. Stage A needs no hardware and also helps the full refresh. Stages B and D need the HAT, which is parked today (owner, 2026-12-04). tano runs every command on the Pi in their own SSH tab.

### Stage A — Software preparation on the Mac (no hardware, no rule change)

These items stay inside the accepted rules (full refresh, 180 s). They are useful even if the partial refresh fails.

- **A1. Change locality of the dither (test first).** `toPalette` of the HAT E uses error diffusion only on pixels that are not palette colours ([ADR-0012](../adr/0012-display-profile.md)). Text edges (anti-aliasing) and images are off-palette, so a change in one widget can change pixels outside its box. Write a test: render a dashboard two times with only the clock value changed, apply `toPalette`, and check that `diffBounds` stays inside the clock tile. If the test fails, the proposed fix is a **tile-bounded dither**: the diffusion does not cross a tile edge. This changes golden images, so it needs its own card.
- **A2. Pure window planner (in `display`).** `planWindow(prev, next, caps) → { mode: 'full' } | { mode: 'partial', region }`:
  - takes `diffBounds`, aligns x down and the right edge up to multiples of 4 (from `capabilities.partial.alignX/alignW`);
  - one window only (`maxWindows: 1`): if two tiles change, the window is the bounding box of both;
  - returns `full` if the aligned box is larger than a threshold (proposal: 50 % of the screen), because a partial gives no gain then.
  Tests with fixed frames. No coordinator change yet.
- **A3. Byte packer for a window.** `packWindow(indexed, region) → Uint8Array` (2 pixels per byte, row by row, high nibble first, like `packNibbles`). Test against inky's packing rule.
- **A4. Layout guidance (docs).** For a dashboard that wants per-minute values, put the live widgets (clock, price) **next to each other** in one strip, use only palette colours (theme tokens) and no images in that strip. Then the one window stays small.

### Stage B — Experiment 1 on the HAT at 180 s (card 0.10, extended)

Card 0.10 already allows a test of `0x83` with 180 s between refreshes, after card 0.8. Three parts of stage B go further than card 0.10. They are **proposed extensions** and need tano's approval:

- **The Python route.** A small Python script uses the official Waveshare `epdconfig.py` for pins and SPI (the fallback path of ADR-0009), plus the inky window sequence. Thus stage B does not wait for the Node SPI work of card 0.8.
- **Register writes that the Waveshare driver does not do:** PSR `00 4F 6E` after power off, and other PLL values.
- **`EPD_init_fast`** (step 7b). It changes power and VCOM registers (`01`, `06`, `82`), so it has more risk than a window test. It is a separate, optional step.

The script uses the Waveshare init, and changes only the bytes that a step tests. Each step starts ≥180 s after the end of the previous refresh, and each run ends with deep sleep and PWR cut. Steps:

1. **Baseline:** 3 full refreshes at `NORMAL`. Record the BUSY time and the room temperature.
2. **Window, inky sequence:** a 200×80 box at x = 100 (multiple of 4). Check Q1 (photo of the full screen before and after) and Q2 (BUSY time). Repeat at `MEDIUM` and `FAST`.
3. **After a PWR cut (Q5):** full refresh, deep sleep, PWR cut, wait 180 s, then init again and send only the window. The outside area must stay unchanged.
4. **End row (Q4):** a box with a one-pixel line on its last row, with both conventions.
5. **Drift (Q3), variant `0x12 01`:** in the same box, alternate two images for 10 partials (≥180 s apart, about 30 min). Photos with a fixed white balance after 1, 5 and 10. Compare a white area inside and outside the box. Then **one full refresh** (recovery): check that the drift goes away.
6. **Drift, variant `0x12 00`** (GxEPD2 style): the same 10 partials, then one full refresh. This checks the drift hypothesis. The full refresh between the two variants prevents drift from one variant in the results of the other.
7. **AC waveform step (Q6):** repeat step 2 with and without `0x00 4F 6E` after power off.
8. **Speed (Q4b):** full refreshes with `0x30` = `03` (Waveshare), `08`, `04` and `07`. Record the time and a photo of the 6 colour stripes.
   - 7b. **Optional, separate approval:** one full refresh with `EPD_init_fast`.

Stage B has about 37 refreshes at ≥180 s each, so it takes about 2 hours. tano can split it over several sessions.

Output: a table of times, the photos, and the answers to Q1–Q6 in ADR-0017.

### Stage C — Decision gate (tano)

| Result of stage B | Decision |
|---|---|
| Window works, outside unchanged, no drift after 10 partials | Go to stage D (proposal for <180 s) and stage E (implementation at 180 s first) |
| Window works, but drift after N partials | Stage E with `maxPartialsBeforeFull = N − 1` and a full refresh every hour |
| Window does not work, or it disturbs the outside area | Stop the partial work. Use the fallback (section 5) |

### Stage D — Experiment 2 below 180 s (needs tano's explicit approval first)

This stage breaks the 180 s rule of the manufacturer for a test, so it needs tano's written acceptance before it starts. Proposal:

- Run Pimoroni's cadence on the HAT (E): a partial of the clock box every 60 s at `FAST`, a full refresh at `NORMAL` every hour, for 8 hours, under observation.
- Record: BUSY time of each refresh, the HAT temperature (touch or IR thermometer), photos every hour, any error.
- Then 24 hours unattended at the approved cadence, with photos at the end.
- If the result is good, write the ADR of section 6.2.

### Stage E — Implementation (after the gate)

1. **Types (additive):** `PresentRequest` adds `{ mode: 'partial'; region: Rect; bytes: Uint8Array }` (already planned in `packages/types/src/display.ts`). `RefreshPolicy` adds `minPartialIntervalMs` and `fullEveryMs`. Migration not necessary (no persisted data).
2. **HAT (E) profile:** `capabilities.partial = { alignX: 4, alignW: 4, maxWindows: 1 }` and a policy with full-only defaults until the gate passes.
3. **Adapter:** `present({ mode: 'partial', region, bytes })` runs the sequence that passed stage B. It always ends with sleep and PWR cut (INV-008), exactly as the full path. A BUSY timeout marks `lastPresented.valid = false` (already in ADR-0005): the next refresh is a full refresh.
4. **`transition` (pure, in `core`):** chooses the mode. A full refresh when one of these is true: `force` (manual, maintenance), no last presented frame (for example after a restart), `!lastPresented.valid`, `partialsSinceFull ≥ maxPartialsBeforeFull`, `now − lastFullEndMono ≥ fullEveryMs`, or the planner returns `full`. Otherwise partial. The cooldown is `minPartialIntervalMs` after a partial, and `minIntervalMs` after a full. New context fields: `partialsSinceFull`, `lastFullEndMono`. New test cases (with a fake clock):
   - three partials then a full when `maxPartialsBeforeFull = 3`;
   - a failed partial makes the next refresh full;
   - a manual request is always full;
   - the hourly full refresh happens also when only partials are requested.
5. **Executor:** keeps the last presented `IndexedFrame`, calls `planWindow`, and packs only the window bytes.
6. **Editor:** a per-dashboard setting "live strip" is a later item. It is not part of this plan.

### Stage E, open items: what starts a refresh each minute

Stage E tells how to present a window, not when. These items are **open**, with proposals:

- **Trigger [PROPOSED].** The coordinator reacts only to `snapshot.updated`, dashboard events and `refresh.requested` (ADR-0005). A clock has no snapshot. Proposal: a `clock` provider that publishes a snapshot each minute, through the normal polling path. Then the coordinator does not change (rule 7), and a dashboard without a clock widget does not refresh each minute. Alternative: a minute timer inside the coordinator state machine (rule 8 allows internal timers), but then every dashboard refreshes each minute.
- **Cadence [OPEN].** The cooldown counts from the **end** of `present()`. With `minPartialIntervalMs = 60 s` and a refresh of 15–20 s, the real period is about 75–80 s, plus `coalesceMs` (10 s). For a clock that changes on each minute, either count the partial cooldown from the start of `present()`, or set `minPartialIntervalMs` to about 40 s and let the minute snapshot set the rhythm. Either change goes in the ADR of section 6.2.
- **Staleness [OPEN].** The frame renders at the start, and the panel shows it 15–20 s later. Proposal: render the clock for the time at the expected end of the refresh (`ctx.now` = now + measured refresh time, rounded to the minute), or accept a lag of about 20 s.
- **Unsynced clock [PROPOSED].** The Pi has no hardware clock. When the wall clock is not synced, the clock widget shows its `unbound`/`stale` state and the clock provider publishes nothing, so there is no per-minute refresh.

## 5. Fallback, if the windowed refresh fails or the gate says no

- **Coarse cadence:** full refresh at most every 180 s (today's rule), and the clock shows `HH:MM` only at the refresh time, or a "last update" time.
- **Fewer useless refreshes:** a provider can declare a change threshold (for example, the Bitcoin price changes by more than 0.5 %). This is a capability or provider proposal, not part of this plan.
- **A second display for live values:** the RFP already has a 7" LCD adapter ([ADR-0012](../adr/0012-display-profile.md)), or a small B/W e-paper with a real 0.3 s partial refresh (for example a 2.13" panel) for the clock. Both need their own decision.

## 6. Proposed ADR changes (not applied)

### 6.1 ADR-0017 (Proposed) — after stage B

Add the stage B results (Q1–Q6), the confirmed command sequence, and change "Postponed: merge and align rectangles" to "Done in `planWindow`".

### 6.2 New ADR — partial refresh cadence on the HAT (E) (Proposed, only after stage D)

- Partial refresh of one window at an interval of `minPartialIntervalMs` (value from stage D; 60 s if the test is good), at `FAST` or `MEDIUM` speed.
- Full refresh at `NORMAL` every `fullEveryMs` (proposal: 1 h) and after `maxPartialsBeforeFull` partials (value from stage B/D).
- The 180 s minimum stays for full refreshes.
- Sleep and PWR cut after each refresh stay (INV-008, no change).
- AGENTS.md rule 5 and RFP §9.3 change to "180 s for a full refresh; the partial interval comes from this ADR". This needs tano's acceptance.

## 7. Proposed cards

| Card | Scope | Needs |
|---|---|---|
| P.1 | Test of dither locality (A1); tile-bounded dither if the test fails | — |
| P.2 | `planWindow` + `packWindow` (A2, A3), pure, with tests | — |
| P.3 | Layout guidance for live strips (A4) | — |
| 0.10 (extended) | Stage B script and measurements | HAT back on the Pi; tano approves the extensions (Python route, PSR/PLL writes; fast init separately); tano runs it |
| P.6 | Minute trigger, cadence and staleness (stage E open items), as part of the ADR of section 6.2 | stage D result |
| P.4 | Stage D long run below 180 s | tano's approval; 0.10 passed |
| P.5 | Types, profile, adapter partial path, `transition` rules (stage E) | 0.10 passed; ADR-0017 updated |

## 8. Sources read in this session

- Waveshare official driver `epd7in3e.py` (master).
- GxEPD2 `GxEPD2_730c_GDEP073E01.cpp` and `.h` (master).
- Pimoroni `inky_e673.py` and `examples/spectra6/clock.py` (main), commits `2ef957e`, `72b4775`, `1560493`, `5472576`.
- Pimoroni `inky_e640.py` and `inky_el133uf1.py` (the `DRF_PARTIAL` values).
- GDEP073E01 datasheet v1.0, command table (text extracted by the research agent; the `12h 01h` row was checked in this session).
- Earlier session (2026-12-04) research report on partial refresh, which produced ADR-0017.
- Research agent reports (2026-12-05) on experience and lifetime, and on the controller command set. Their forum and marketing claims keep the confidence label of the source.
