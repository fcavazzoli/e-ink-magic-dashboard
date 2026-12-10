# A clock with a 15 s step on the 7.3" Spectra 6 panel: options

- **Status:** Research only. Not a project decision. The project rules (180 s minimum, sleep after each refresh) are ignored here on purpose, at tano's request (2026-12-05). The risks are listed.
- **Date:** 2026-12-05
- **Question:** a clock whose hands move every 15 s, on the Waveshare 7.3" e-Paper HAT (E) (E Ink Spectra 6, panel ED2208-GCA / GDEP073E01).
- **Method:** four research agents in parallel (controller tricks, prior art, clock geometry, other hardware). The claims that decide the answer were checked in this session against the primary source (marked *verified*).

Confidence: **H** = code or datasheet; **M** = vendor or author statement, or one-unit measurement; **L** = forum anecdote.

## 1. Short answer

1. **With the stock waveform, 15 s is marginal or impossible.** A refresh is about 18–20 s at room temperature, measured on the BUSY pin (*verified*, [Pimoroni forum](https://forums.pimoroni.com/t/inky-impression-2025-edition-took-twice-the-time-to-refresh/28016), M), and longer when cold. A windowed refresh (`0x83`) flashes only its box, but it is not faster (GxEPD2 uses the same 15 s timeout, H). A faster frame rate (`0x30`) shortens it, with weaker colours. Realistic step with stock waveforms: 20–30 s.
2. **With a custom waveform, 15 s is possible, with limits.** A public project ([jonasniesner/epaper-lut-research](https://github.com/jonasniesner/epaper-lut-research), MIT, 2026-11-25) decoded the waveform table of Spectra 6 controllers and measured custom tables on a 7.3" panel (*verified* in its docs). Its numbers that matter for a clock:
   - **"Home/mark" table: 0.93 s per update.** Pixels toggle between pale yellow (home) and navy (mark). Stable over 100 updates. Table `luts/s6/s73_homemark_H16M10.bin`. (M, one unit)
   - **Blue hands on a white face: about 9 s per update.** Blue from white is 1.0 s, but white from blue is 9.0 s, and one refresh lasts as long as its longest track. (M)
   - **Black hands on white: about 11 s.** (M)
   - These are experimental, can damage the panel (the repo says so), and need a stock full refresh about every 10 updates in most modes.
3. **The safe way to get real 15 s motion with the colour look is mechanical:** a small Pi-driven stepper with real hands in front of the e-paper dial. The panel then changes rarely.
4. **Only one number decides the e-paper options:** the BUSY time of one windowed refresh on our unit. Measure it first (section 5).

## 2. What the controller allows (reverse engineering)

| Fact | Source | Conf. |
|---|---|---|
| The controller accepts a waveform table of 800 B in register `0x20`. PSR byte 2 bit 7 selects it instead of the OTP waveform (7.3": `00 5F 69` → `00 5F E9`). Registers `0x21`–`0x2F` have no effect. *Verified.* | epaper-lut-research `docs/format-s6.md` | H (their code), M (one unit) |
| The stock PSR of their 7.3" panel (`5F 69`) is the same as in the Waveshare, GxEPD2 and Pimoroni inits. So it is very likely the same controller class. | same, and the three drivers | M (inference) |
| A refresh lasts as long as the longest track in the table, used or not. The window size does not change the time. *Verified.* | `format-s6.md`, `partial-modes.md` | M |
| Frame time on the 7.3" (ms per frame, rate codes 0–7): 40.4 / 31.4 / 23.5 / 20.2 / 15.6 / 13.4 / 11.9 / 10.1. Stock uses code 3. Faster codes lose black and green colour (9–19 dE00 at codes 5–7). *Verified (table).* | `format-s6.md` | M |
| Forcing a temperature to select a faster OTP waveform did not work on the 7.3". | `docs/all-modes.md` (via agent) | M |
| A black/white-only fast mode does not exist: black and white are the slowest tracks (10.8–11.5 s). | `partial-modes.md` table | M |
| Shortest working tracks on the 7.3" (seconds, from → to): W→B 1.0; B→W 9.0; any→K 10.8; K→W 11.5; W→Y 6.9. *Verified.* | `partial-modes.md`, "Host-aware" | M |
| Host overhead was about 14 s on their rig. Cache the tables on the device. Their "lean cycle": no reset and no init per update, but power off (`02 00`) after every update. A reset per update "washed held dark ink". *Verified.* | `partial-modes.md` | M |
| Safety rules: never program OTP; rails and VCOM only inside the stock values of your own panel; a charge check (`epdlut.lint`) before each upload; `02 00`, never a bare `02` (it leaves ±15 V on); stock full refresh every ~10 fast updates; long-term effect not tested. *Verified.* | `docs/safety.md` | H (rules), lifetime unknown |

## 3. Options

| # | Option | Step time | Look | Risk | Effort |
|---|---|---|---|---|---|
| A | **Stock window + faster frame rate** (Pimoroni recipe: `0x83`, `0x12 01`, border floating, PLL `07`) and a small changing area (rim dot) | ~12–20 s, not measured; 15 s marginal, 30 s sure | full colour, flash in a small box | low–medium (vendor waveform; drift; above the 180 s guidance) | low |
| B | **Custom table, host-aware tracks**: white face, blue hands | ~9 s + overhead | white and blue only in the live area | high (custom waveform, one-unit data) | high |
| C | **Custom table, home/mark**: pale-yellow face, navy hands | ~1 s + overhead | two colours in the live area | high | high |
| D | **Physical hands** (stepper such as VID28-05 / X27.168 on a clear front plate; e-paper is the dial) | any (motor) | full colour dial + real hands; parallax 3–6 mm | low (mechanical, homing) | medium |
| E | **Other panel for the clock**: 7.5" B/W V2 (0.4 s partial), or a small B/W e-paper / memory LCD inset | 0.3–0.4 s | B/W only (or mixed panels) | low | low–medium |

## 4. Clock design rules (apply to A, B and C)

From the geometry agent (dial radius 220 px, 15 s steps):

- **A full-length hand is the problem.** Each step changes pixels from the hub to the tip. The box contains the hub, and near 45° it is about 170×150 px (6.7 % of the screen). The hub, the other hand and the ticks in the box flash too.
- **A rim dot or a "floating" pointer (only r = 150–200 px) keeps the box at or below about 50×50 px (0.2–0.6 %), at all angles.**
- **Move the hour hand every 5 or 12 minutes**, merged into that step. At 15 s it moves 0.26 px, which is nothing.
- **Do not use 90° jumps** (a hand that turns once per minute): the box is 11–14 % of the screen.
- **Keep an empty track** for the moving element, and keep coloured static content out of every box.
- **Start the refresh T seconds before the step**, so the image lands on time.
- **Put the stock full refresh at :00 of the hour** (or every N updates). At 18–20 s it uses one step; skip :00:15.
- For B and C: render the live area only in the colours of the chosen table (white/blue, or pale yellow/navy).

## 5. Experiment ladder (on the Pi, each step decides the next)

1. **Measure the stock numbers** (option A). Full refresh and a 32×32 window, at PLL `08` (and Waveshare's `03`), `04` and `07`. Record BUSY time and room temperature. If a FAST window is ≤ 12 s, option A gives a 15 s rim-dot clock with only vendor waveforms. Stop here if it is good enough.
2. **Read the live waveform** (read only): `0xA1` returns the 800 B OTP table that the chip uses now; log the temperature first. Build the stock replica with the repo tools, upload it to `0x20` with PSR `5F E9`, and check that the BUSY time and the colours match a stock refresh. This proves that our panel is the same class and that the upload path works. Risk is low, because the replica is the stock waveform.
3. **Home/mark test** (option C): upload `s73_homemark_H16M10.bin`, with the rail bytes taken from **our own** table header (not copied), VDCS `0x0F` only if our set uses it, PLL `02`, POF `02 00`. Toggle a test patch 20 times, then 100 times with a stock refresh every 10. Measure BUSY time and drift against an untouched strip.
4. **Blue-hands test** (option B): the host-aware tracks W→B and B→W only. Expect about 9 s.
5. **Endurance**: the chosen mode at 15 s for 1 hour, then 8 hours under observation, then 24 hours. Photos every hour. Nobody has tested more than 100 updates; a 15 s clock makes 5,760 updates per day.

Run every step through `epdlut.lint` and the safety rules of the repo. Keep the BUSY timeout (≥ 60 s for custom tables, ≥ 120 s for stock).

## 6. Recommendation

1. **Do step 1 first.** It costs one hour, uses only vendor waveforms, and may be sufficient with a rim-dot design.
2. **If you want a true 15 s step on this panel**, go to steps 2–3 (custom table, home/mark or blue hands). Accept the risk to the panel, and plan for a spare panel.
3. **If the panel must last and look perfect**, choose option D (physical hands over the e-paper dial).

## 7. Sources

- [jonasniesner/epaper-lut-research](https://github.com/jonasniesner/epaper-lut-research): `docs/format-s6.md`, `docs/partial-modes.md`, `docs/safety.md` (read in this session); `docs/all-modes.md`, `docs/reproduce.md`, `luts/` (via the agent).
- [Pimoroni inky](https://github.com/pimoroni/inky): `inky_e673.py`, `examples/spectra6/clock.py`.
- [GxEPD2](https://github.com/ZinggJM/GxEPD2): `GxEPD2_730c_GDEP073E01.*`.
- [Pimoroni forum: 7.3" 2025 refresh time](https://forums.pimoroni.com/t/inky-impression-2025-edition-took-twice-the-time-to-refresh/28016) (read in this session).
- [Soldered Inkplate 13SPECTRA partial example](https://github.com/SolderedElectronics/Inkplate-Arduino-library) (via the agent): a 200×200 square every 3 s plus refresh, no timing published.
- Hardware: [Waveshare 7.5" B/W V2 manual](https://www.waveshare.com/wiki/7.5inch_e-Paper_HAT_Manual), [Adafruit X27.168](https://www.adafruit.com/product/2424), [JDI memory LCD driver](https://github.com/andelf/memory-lcd-spi) (via the agent).
- Not confirmed: a Pimoroni statement that the "clear phase cannot be skipped" (not found in the cited thread); "Spectra 6 Plus, 7 s" (blogs only); the "0.4 s partial" on the Good Display page (template text).
- Earlier plan: [2026-12-05-partial-refresh-plan.md](2026-12-05-partial-refresh-plan.md).
