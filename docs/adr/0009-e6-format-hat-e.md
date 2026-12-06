# ADR-0009 — E6 format and HAT (E) driver

- **Status:** Proposed (we know the format from the code of the official driver). Pending only the validation on the real panel (Phase 0: format, refresh time, colors and `spi-device`). **Changed (2026-12-06):** item 3 (the Node port with `spi-device`) is replaced by item 4 (the official Python driver through a helper), by an owner decision: [ADR-0021](0021-hat-e-through-the-official-python-driver.md) (Accepted)
- **Date:** 2026-12-04
- **Related:** RFP §2.2, §9.1, §18.8; INV-008, INV-015; [ADR-0012](0012-display-profile.md), [ADR-0017](0017-prepare-partial-refresh.md); [pinout](../hardware/pinout.md); [review](../review-2026-12-04.md) F2, F4, F5, F8

## Context

The RFP prohibits an invented encoding: first, reproduce the official demo. The review read the official driver (`epd7in3e.py` and `epdconfig.py` in `waveshareteam/e-Paper`).

## What the official driver says

| Topic | Value |
|---|---|
| Buffer | 800×480, **4 bits per pixel**, 2 pixels per byte (high nibble first) = **192,000 bytes** |
| Color indices | 0 black, 1 white, 2 yellow, 3 red, 5 blue, 6 green. Index 4 is not used. "Clear" = `0x11` |
| Demo palette | Ideal RGB (255,0,0, and the other colors), not the real colors of the panel |
| Demo quantization | PIL `quantize` (Floyd–Steinberg by default) |
| SPI | mode 0, 4 MHz, CS = kernel CE0 (confirmed in `epdconfig.py`) |
| BUSY | active low; the demo reads it **with no timeout** |
| Refresh sequence | `0x04` power on → `0x12` refresh → `0x02` power off |
| Sleep | `0x07 0xA5`, wait 2 s, cut `PWR` |
| Pins | RST 17, DC 25, CS 8 (CE0), BUSY 24, **PWR 18**, confirmed against `epdconfig.py`; active SPI also reserves CE1 (GPIO 7). Full list: [pinout](../hardware/pinout.md) |
| Refresh time | The sources do not agree: 12 s (product page), ~25 s (wiki), ~19–20 s measured by a user on the Core Electronics forum. **Measure it in Phase 0.** Measured on our panel: about 30.3 s with the driver default (see "Measured on the panel") |
| Partial refresh | The official driver does not implement it. The window command `0x83` exists on the sibling panel, not tested on the HAT (E): see [ADR-0017](0017-prepare-partial-refresh.md) |
| "24 bits" in the wiki | Refers only to the input BMP of the demo |

## Decision

1. **Keep the palette separate from the encoding** ([ADR-0012](0012-display-profile.md)). The renderer produces an RGB `Frame`. `profile.toPalette` quantizes it (with dithering) to an `IndexedFrame` of palette **indices**. The encoder (`profile.encode`) only packs indices into nibbles. The acceptance test of the encoder is **indices → bytes** against the packing of the driver, not image → bytes (we cannot match the PIL dithering byte for byte).
2. **Two palettes:** `nominalRgb` (the driver palette) and index for the encoder; `measuredRgb` (real colors of the panel, measured in Phase 0) to choose the nearest color, diffuse the error and show the preview.
3. **Driver in Node.** Port the init/refresh/sleep sequence (~100 lines) behind the `SpiPort` and `GpioPort` ports of `display/adapters` ([ADR-0012](0012-display-profile.md)). For SPI, use `spi-device`. Its last version is from 2021, it has no maintenance and nobody tested it on Node 22. Thus, **verify it in Phase 0** (card 0.8) before you depend on it. **Panel `GpioPort` [PROPOSED]:** no native binding. Use the libgpiod v2 tools as child processes with fixed arguments ([ADR-0008](0008-buttons-and-reset.md)). A long-lived `gpioset --interactive` owns RST, DC and PWR and receives the changes through stdin. The adapter waits for BUSY with `gpiomon` (rising edge) and a timeout in Node. DC changes for each command, but there are only some tens of changes for each refresh. The cost of the pipe is not important compared to a refresh of some seconds. Card 0.8 verifies it. If it is not sufficient, use the Python fallback of item 4. Mandatory differences from the demo: **timeout on BUSY**, and `sleep()` and the cut of `PWR` in `finally`.
   - **Wait for BUSY without a lost edge [PROPOSED]:** the adapter starts `gpiomon` **before** it sends the refresh command (`0x12`). When `gpiomon` listens, the adapter reads the current level with `gpioget`. A high BUSY counts as "done" **only after the adapter saw it low** (through `gpiomon` or `gpioget`) after the command. Thus, a BUSY that is still idle before the panel starts does not count as a completed refresh. That error would cut `PWR` during the refresh. If the adapter already saw it low and the read gives high, it does not wait for an edge that already occurred. If not, it waits for the rising edge from `gpiomon` with a timeout. Card 0.8 sets the exact sequence. Card 0.8 verifies that libgpiod v2 lets `gpioget` read a line that `gpiomon` holds. If the answer is "busy", the fallback is a long-lived `gpiomon` on both edges, with the level kept in Node (initial level read with `gpioget` before it starts).
   - **`sleep()` always cuts `PWR`**, also if the sleep command (`0x07 0xA5`) fails or BUSY does not respond. It rejects only if it also could not cut `PWR`. This is the contract of `DisplayAdapter.sleep()` in [ADR-0012](0012-display-profile.md), and the coordinator depends on it ([ADR-0005](0005-refresh-coordinator.md)). The adapter sends the 192 KB buffer **in chunks** (spidev has a default `bufsiz` of 4096), or you increase `spidev.bufsiz` in `cmdline.txt`.
4. **Fallback:** if `spi-device` does not work in Phase 0, or the Node driver fails in Phase 3, call the official Python driver as a child process with the buffer already packed.
   - **Owner decision (tano, 2026-12-06):** use this item, not item 3. The decision, its reasons (`spi-device` needs an `allowBuilds` entry, has had no release since 2021 and is not tested on Node 22; plain Node cannot set the SPI speed without an `ioctl`; the official driver already operates this panel through the clock script of tano) and the details of the helper are in [ADR-0021](0021-hat-e-through-the-official-python-driver.md). The mandatory differences from the demo of item 3 stay: the helper has a timeout, checks that BUSY went low after `0x12`, and always does the sleep and the PWR cut. The edge-based BUSY wait of item 3 (`gpiomon`) is not used: the driver polls the level, so the end of a refresh cannot be lost.
5. There is no maintained Node driver for 7in3e (the only npm package that we found wraps the Python driver).
6. **The code does not fix the refresh time.** The adapter waits for BUSY with a timeout. The timeout and all estimates come from the Phase 0 measurement. The fixed 25 s exist only in the **development simulator** (LCD profile with simulation, RFP §9.4). **Note (2026-12-06):** there is no LCD profile any more ([ADR-0020](0020-e-ink-hat-e-is-the-mvp-display.md)). The development simulation is the file profile with `simulateHatE`, which applies only the 180 s policy and has no simulated refresh time yet (open question of ADR-0020).

## Phase 0

1. Enable SPI and run the official demo with no changes. Measure the real refresh time (several runs, with the ambient temperature recorded).
2. Test `spi-device` on Node 22 armhf: it compiles in the CI container, loads on the Pi and sends the 192 KB buffer in chunks (card 0.8). **Changed (2026-12-06):** not necessary any more. Card 0.8 runs the Python helper from Node on the Pi ([ADR-0021](0021-hat-e-through-the-official-python-driver.md)).
3. Show an image with 6 stripes, one for each color, and **measure the real colors** (photo with fixed white balance, or colorimeter). Store `measuredRgb`.
4. Store as a fixture a known index buffer and the bytes that the driver packs (`getbuffer` with an image that has only colors of the nominal palette), in `packages/display/src/hat-e/__fixtures__/` **[PROPOSED]**. `measuredRgb` goes in `packages/display/src/hat-e/measured.json` **[PROPOSED]**.

## Measured on the panel

Note (2026-12-06). These are facts from tano's own clock on the real panel (2026-12-03). They are not decisions.

| Setting | One full refresh | Whole update |
|---|---|---|
| Driver default (register `0x30` = `0x03`) | about 30.3 s | about 34 s |
| "FAST" (register `0x30` = `0x07`) | about 15.3 s | about 18.6 s |

- tano found the colors fine in FAST.
- The Pi reported under-voltage during these runs. Check the power supply (card 0.2) before more measurements.

Note (2026-12-06). The same panel through our helper ([ADR-0021](0021-hat-e-through-the-official-python-driver.md)), started from Node by `panel-check` (checklist item 4), measured from the start of Python to the PWR cut: 35.5 s with the driver default and 20.4 s with FAST. These times include the Python start, the init, the transfer and the sleep. The Pi still reported under-voltage.
- Card 3.2 can use FAST as an option **[PROPOSED]** ([ADR-0018](0018-phase-1-implementation-defaults.md), row "HAT (E) refresh mode for card 3.2"). The driver default stays the reference until card 3.2 decides. The BUSY timeout must be longer than the slowest measured refresh.
- The encoding of this ADR is validated: the `getbuffer` bytes of the official driver (card 0.6 fixture, 2026-12-06) are equal to the output of `packNibbles` (card 3.1).

## Open questions

- License of the Waveshare demo, to know if we can copy the sequence or must write it again.
- Board revision (the current one is universal 3.3 V / 5 V; verify it before you apply power).
- Are `gpioset --interactive` + `gpiomon` sufficient for RST, DC, PWR and BUSY? Can `gpioget` read BUSY while `gpiomon` holds it? Card 0.8 answers this. If not, use the long-lived `gpiomon` of item 3 or the Python fallback of item 4.
