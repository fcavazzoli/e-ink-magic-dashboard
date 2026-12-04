# Research: fast and partial refresh, as near to a paper tablet as possible

- **Date:** 2026-12-04
- **Status:** Research. This note decides nothing. [ADR-0019](../adr/0019-it8951-fast-partial-profile.md) (Proposed) takes option B.
- **Related:** [ADR-0009](../adr/0009-e6-format-hat-e.md), [ADR-0012](../adr/0012-display-profile.md), [ADR-0017](../adr/0017-prepare-partial-refresh.md), AGENTS.md rule 5 (180 s).

Evidence labels: **measured** (timed on hardware by someone), **code** (read from driver source), **claimed** (vendor or maintainer statement), **inferred** (our reasoning), **unverified** (only a search summary; the page did not open). Waveshare, Crowd Supply and some Pimoroni pages returned 403 or 429, so their figures are unverified.

## 1. Result in one paragraph

The current panel, the Waveshare 7.3" HAT (E) with E Ink Spectra 6, cannot feel like a paper tablet. Its waveform is inside the panel controller, and the only documented update is one full refresh of 12.5–20 s (measured). Paper tablets use a different hardware path: a raw panel driven by a timing controller (TCON) that applies fast waveform modes (A2, DU, Regal) to small rectangles in 20–450 ms. To get a tablet-like screen, change the display hardware. The software design can stay: ADR-0012 profiles and ADR-0017 already let a new profile declare partial refresh.

## 2. The current panel: Waveshare 7.3" HAT (E), Spectra 6

| Option | Time for each update | Quality | Risk | Evidence |
|---|---|---|---|---|
| Full refresh (Waveshare driver) | 12.5–20 s for the refresh; 24–28 s end to end; more than 32 s in a cold room | Reference | None known | Measured: [GxEPD2 .h](https://raw.githubusercontent.com/ZinggJM/GxEPD2/master/src/epd7c/GxEPD2_730c_GDEP073E01.h) 12.468 s, [Arduino forum](https://forum.arduino.cc/t/gxepd2-1-6-0-help-nano-esp32-despi-c73-gdep073e01/1322938) 13.89 s, [Core Electronics](https://forum.core-electronics.com.au/t/7-3-6-color-epd-refresh-rate-ws-27875/23398) 19–20 s, [Pimoroni forum](https://forums.pimoroni.com/t/inky-impression-7-3-2025/27727) about 18 s; cold: [Pimoroni CHANGELOG](https://raw.githubusercontent.com/pimoroni/inky/main/CHANGELOG.md) |
| Window refresh, command 0x83 then 0x12 with data 0x00 (GxEPD2) | Not published. The driver gives it the same time limit as a full refresh (15 s) and sets `hasFastPartialUpdate = false` | One user saw the white become more blue after each window refresh | Color drift; long-term effect unknown | Code: [GxEPD2 .cpp](https://raw.githubusercontent.com/ZinggJM/GxEPD2/master/src/epd7c/GxEPD2_730c_GDEP073E01.cpp); observation: [Seeed forum](https://forum.seeedstudio.com/t/ee04-and-spectra-6-7-3-partial-refresh/295260) |
| Window refresh, 0x83 then 0x12 with data 0x01 (Pimoroni `inky_e673`) | Not published; same 40 s limit as a full refresh | Unknown | Unknown | Code: [inky_e673.py](https://raw.githubusercontent.com/pimoroni/inky/main/inky/inky_e673.py). Columns are rounded to multiples of 4 |
| Faster frame rate, register 0x30 = 0x07 (120 Hz) | Not published | Less saturation, mostly blue and green (driver comment) | Low | Code: [inky_e673.py](https://raw.githubusercontent.com/pimoroni/inky/main/inky/inky_e673.py) |
| Black and white only | No data | — | — | No evidence found |
| "0.4 s partial refresh" (Good Display page) | Claimed 0.4 s | — | — | Claimed on [good-display.com/product/533](https://www.good-display.com/product/533.html). No driver uses it |

Conclusions for the current panel:

- A window refresh makes the changed **area** smaller. No source shows that it makes the **time** shorter (inferred from code and missing data).
- The best case is "a full refresh with a smaller visible flash", not a tablet-like update.
- Waveshare's driver has no partial or fast function ([epd7in3e.py](https://raw.githubusercontent.com/waveshareteam/e-Paper/master/RaspberryPi_JetsonNano/python/lib/waveshare_epd/epd7in3e.py)). ESPHome ignores the partial flag for Spectra 6, and the Inkplate 13SPECTRA FAQ says "doesn't support partial updates".
- E Ink's 2025 "Ripple" waveform announcement for Spectra gives no speed figure. The "Spectra 6 Plus, 7 s" figure exists only in blogs (unverified).
- Pimoroni says 7.3" panels made from April 2026 use an "AC waveform" with a 28 s refresh (unverified).

The optional Phase 0 card 0.10 (test 0x83 on the real panel) stays useful. It can measure the time, the drift after 1, 3 and 5 window refreshes, and the effect of register 0x30. Do not expect a result faster than a few seconds.

## 3. How paper tablets do it

Kindle, Kobo, Boox and reMarkable drive a raw panel through an SoC display controller (EPDC) or a software TCON. For each update, the software gives a rectangle, a waveform mode and a marker ([FBInk mxcfb headers](https://raw.githubusercontent.com/NiLuJe/FBInk/master/eink/mxcfb-kobo.h)).

| Mode | Time | Grays | Ghosting | Source |
|---|---|---|---|---|
| INIT | about 2000 ms, many flashes | ends white | clears all | [fbink.h](https://raw.githubusercontent.com/NiLuJe/FBInk/master/fbink.h) |
| GC16 | about 450 ms (claimed); 330–445 ms on reMarkable 2 (measured) | 16 | lowest; flashes | [fbink.h](https://raw.githubusercontent.com/NiLuJe/FBInk/master/fbink.h), [swtcon](https://github.com/yobert/swtcon) |
| GL16 | about 450 ms | 16 | some | [fbink.h](https://raw.githubusercontent.com/NiLuJe/FBInk/master/fbink.h) |
| REAGL / GLR16 (Boox "Regal") | about 300 ms (unofficial) | 16 | compensated; no flash; best for text | [Onyx unofficial docs](https://progressive-kiwi.github.io/onyx-inking-unofficial-docs/epd-rendering.html) |
| DU | 120–260 ms (sources do not agree) | to black and white | light | [fbink.h](https://raw.githubusercontent.com/NiLuJe/FBInk/master/fbink.h) |
| A2 | 20–120 ms (sources do not agree) | black and white | accumulates | [fbink.h](https://raw.githubusercontent.com/NiLuJe/FBInk/master/fbink.h), [Onyx unofficial docs](https://progressive-kiwi.github.io/onyx-inking-unofficial-docs/epd-rendering.html) |

Software rules that we can copy on any hardware:

- **Merge rectangles.** KOReader merges rectangles that overlap or touch into one bounding box and keeps the stronger mode ([uimanager.lua](https://raw.githubusercontent.com/koreader/koreader/master/frontend/ui/uimanager.lua)).
- **Force a full refresh after N partials.** KOReader uses 6 by default; Inkplate uses 10 ([Inkplate docs](https://docs.soldered.com/inkplate/6/basics/partial-update/)). Our `RefreshPolicy.maxPartialsBeforeFull` already has this field.
- **Choose the mode by content.** A2 or DU for UI changes, Regal or GL16 for text, GC16 for images and for the periodic clean refresh.

Color on tablets:

- **Kaleido 3** is a color filter on a black-and-white Carta panel. It uses the black-and-white waveforms, so it is as fast as black and white (inferred). Color is 150 ppi, black and white 300 ppi ([E Ink](https://www.eink.com/brand/detail/Kaleido3)).
- **Gallery 3** (ACeP): 350 ms black and white, 500 ms fast color, 1500 ms best color (claimed, [E Ink](https://www.eink.com/news/detail/E%20Ink_Launches_E%20Ink_Gallery_3_Color_ePaper_for_Sustainable_Digital_Reading)). Not sold to hobbyists.
- **Spectra 6** is for signage. It needs seconds.

## 4. Hardware that a Pi can drive

| Device | Size, resolution | Colors | Fastest partial | Full refresh | Interface | Pi support | Price |
|---|---|---|---|---|---|---|---|
| Waveshare 7.3" HAT (E) (current) | 7.3", 800×480 | Spectra 6 | none | 12.5–20 s (measured) | SPI | Official Python and C | — |
| Waveshare 7.8" / 10.3" IT8951 HAT | 7.8" or 10.3", 1872×1404 | 16 grays | A2 mode exists (unverified time); a full 4bpp image upload took about 0.9 s on a Pi 3 (measured) | under 1 s (unverified) | SPI, USB, I80 | C, Python ([GregDMeyer/IT8951](https://github.com/GregDMeyer/IT8951)), Node packages not tested on a Pi 2 | not found |
| Waveshare 7.5" V2 | 7.5", 800×480 | black and white, 4 grays | 0.4 s (unverified) | 4–5 s | SPI | Official HAT | not found |
| Good Display GDEY075T7 | 7.5", 800×480 | black and white, 4 grays | 0.3 s (claimed) | 3 s | SPI | UC8179 driver needed | not listed |
| Inkplate 10 (ESP32) | 9.7", 1200×825 | grays | 0.62 s (unverified) | 1.61 s | Wi-Fi, UART | Indirect: the ESP32 gets frames from the Pi | $169–199 |
| Modos Glider dev kit (FPGA) | 6" or 13.3" | grays; Kaleido 3 13.3" tested | about 13 ms frame (75 Hz, press) | — | HDMI or DisplayPort + USB | Inferred: the Pi drives it as a monitor; not tested with a Pi 2 | $199 (6"), $599 (13.3") |

Sources: [IT8951 issue #2](https://github.com/waveshare/IT8951/issues/2) (upload times), [GDEY075T7](https://www.good-display.com/product/396.html), [Glider README](https://github.com/Modos-Labs/Glider), [cnx-software](https://www.cnx-software.com/2025/08/06/fpga-modos-paper-dev-kit-supports-e-ink-displays-75-hz-refresh-rate/), [Inkplate 10 sheet](https://www.mouser.com/catalog/specsheets/Soldered_000041.pdf).

Notes:

- **IT8951 on a Pi 2.** The SPI link is the limit. At 24 MHz a full 4bpp frame of 1872×1404 needs about 0.44 s before overhead (inferred). To be fast, send only the changed rectangle, at 1bpp for A2.
- **Fast color at 7–10".** We found no Kaleido 3 HAT or kit at hobby retail. The only hobby path to Kaleido is the Modos kit at 13.3".

## 5. Options

| # | Option | Feel | Color | Cost and work | Fit with the current design |
|---|---|---|---|---|---|
| A | Keep the HAT (E). Optionally test 0x83 and register 0x30 in Phase 0 | Dashboard: one update every few minutes, 15–30 s each | 6 colors | None | Fits now |
| B | Add an IT8951 7.8" or 10.3" HAT as a second profile | Near a tablet: A2/DU partial in a fraction of a second if we send only rectangles | 16 grays | One HAT; a new adapter (SPI, 4bpp/1bpp packer, VCOM) | New `DisplayProfile`, `capabilities.partial`, a mode field in `PresentRequest` (additive, ADR-0017) |
| C | Modos Glider with Kaleido 3 13.3" over HDMI | Tablet-like, the fastest | Kaleido color | $599; 13.3"; Pi 2 HDMI path not tested | New adapter that writes to a framebuffer; the coordinator rules change most |
| D | 7.5" black-and-white SPI panel with partial refresh | 0.3–0.4 s partial | black and white, 4 grays | Cheap | Like option B, but a smaller change to the adapter |

**Recommendation.** If the goal is "as near to a paper tablet as possible", use option B as the next hardware step. It has the tablet waveform modes, a Pi driver path, and a size near the current one. Keep the HAT (E) as the color dashboard profile (option A). Choose option C only if color and tablet speed are both necessary and 13.3" at $599 is acceptable.

## 6. Design changes if we choose option B, C or D

All of them need an ADR. None of them changes the plugin contracts.

1. **Make the refresh limit a profile property.** AGENTS.md rule 5 ("180 s minimum") applies to all e-paper today. Change it to "the profile's `refreshPolicy` gives the limits; the HAT (E) keeps 180 s".
2. **Add a waveform mode to the partial request:** `{ mode: 'partial'; region: Rect; waveform: 'a2' | 'du' | 'gl16' | 'gc16'; bytes }`. This is additive to `PresentRequest` (ADR-0017).
3. **Merge rectangles and promote to a full refresh** after `maxPartialsBeforeFull` partials, in the pure `transition()` function. KOReader's rules are the model.
4. **Track changes with `diffBounds`** on the final frame, as ADR-0017 already says.
5. **Keep sleep after each refresh** only where the profile requires it. A tablet-like profile stays powered while updates continue, and sleeps after a quiet period.

## 7. Not checked

UC81xx or GDEP073E01 datasheet (PDF did not open); Waveshare wiki pages (403); the A2 time on an IT8951 HAT driven from a Pi; Boox "X mode"; reMarkable Paper Pro measured times; GDEM073E01; Inkplate 6COLOR.
