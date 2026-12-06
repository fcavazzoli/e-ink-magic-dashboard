# ADR-0021 — The HAT (E) adapter runs the official Python driver through a helper

- **Status:** Accepted (tano, 2026-12-06): the HAT (E) adapter uses the Python helper (the fallback of ADR-0009 item 4), not `spi-device`. Proposed: the details of the helper and the adapter that the implementer chose (section "Details [PROPOSED]", and [ADR-0018](0018-phase-1-implementation-defaults.md), rows "HAT (E) helper", "HAT (E) helper test" and "HAT (E) panel check")
- **Date:** 2026-12-06
- **Related:** INV-008, INV-015; AGENTS.md rules 4, 5, 9, 10, 11 and 13; [ADR-0001](0001-monorepo-turborepo.md) (`allowBuilds`), [ADR-0005](0005-refresh-coordinator.md), [ADR-0008](0008-buttons-and-reset.md), [ADR-0009](0009-e6-format-hat-e.md) (items 3 and 4), [ADR-0012](0012-display-profile.md), [ADR-0020](0020-e-ink-hat-e-is-the-mvp-display.md); [plan](../plan.md) cards 0.8, 3.2, 3.4; [pinout](../hardware/pinout.md#board-as-tested); [checklist](../hardware/checklist.md) item 4

## Context

[ADR-0009](0009-e6-format-hat-e.md) (Proposed) item 3 ports the driver to Node with `spi-device` for SPI and the libgpiod tools for GPIO. Card 0.8 had to verify this on the Pi. Item 4 gives a fallback: call the official Python driver as a child process with the buffer already packed.

Facts (2026-12-06):

- `spi-device` has an install script (a native module), so it needs an `allowBuilds` entry ([ADR-0001](0001-monorepo-turborepo.md)). Its last release is from 2021, and nobody tested it on Node 22.
- Plain Node (without a native module) cannot set the SPI speed: that needs an `ioctl`.
- The official driver (`waveshareteam/e-Paper`, `epd7in3e.py` and `epdconfig.py`) already operates this panel on the Pi of tano, through his clock script, every 3 min. The Pi has Python 3.13.5, `python3-spidev`, `python3-gpiozero` and Pillow.

## Decision

**Owner decision (tano, 2026-12-06, in chat):** the HAT (E) adapter of card 3.2 uses the Python helper, not `spi-device`.

- The repo does not add `spi-device` or another dependency with an install script. `allowBuilds` stays `{}`.
- A small fixed Python 3 script (the helper) and the official driver files, copied without changes, go into the package `display` and into the Pi artifact. The bytes on the SPI wire are the bytes of the official driver.
- The Node adapter (`display/adapters`) starts the helper as a child process: a fixed interpreter path, fixed arguments, no shell (AGENTS.md rule 10). The packed frame goes through standard input.
- ADR-0009 item 3 (the Node port, `SpiPort` and `GpioPort`, `gpioset --interactive` and `gpiomon`) is not used for the panel. Its safety requirements stay: a timeout on BUSY, and the deep sleep and the PWR cut also on errors. The helper implements them.
- Card 0.8 becomes "the Python helper, started from Node, operates the panel on the Pi". tano does the run on the Pi (item 4 of the [hardware checklist](../hardware/checklist.md)).

Why: no native module and no install script (rule 11, `allowBuilds`); the driver that already works on this panel; no port of the sequence that could differ from the official one.

## Details [PROPOSED]

The implementer chose these details for card 3.2. They are also in [ADR-0018](0018-phase-1-implementation-defaults.md), row "HAT (E) helper".

- **Files.** `packages/display/python/hat_e_helper.py` (ours) and `packages/display/python/waveshare_epd/` (`epd7in3e.py` and `epdconfig.py` without changes, our `__init__.py`, `LICENSE`, `PROVENANCE.md`). The `files` field of `display` contains `python`, so `pnpm deploy` puts them in the artifact next to `dist`. The adapter finds the helper relative to its own module (`HAT_E_HELPER_PATH`).
- **Provenance.** sha256 of `epd7in3e.py` = `8fcb4d2c…3add6`, equal to the driver file on the Pi. sha256 of `epdconfig.py` = `e53e361f…ec9f3` (not compared with the Pi yet: checklist item 4). `pnpm artifact:armv7:check` checks both hashes in the artifact.
- **Helper modes.** `present [--timeout S] [--fast]` reads exactly 192,000 bytes (`packNibbles` output), then runs `init()`, `display(buffer)` and `sleep()` (`0x07 0xA5`, 2 s, `module_exit`). `power-off` only cuts PWR. The input length is checked **before** the driver loads, because the import of `epdconfig` claims the GPIO lines.
- **Timeout.** One limit for the whole present (`signal.setitimer`), default 120 s: about 4× the slowest measured refresh (30.3 s). Node waits 30 s longer (Python start, the 2 s of the sleep), then sends SIGTERM, and SIGKILL 10 s later.
- **Always cut PWR.** On a timeout, an error, SIGTERM or SIGINT, the helper ignores more signals, tries `sleep()`, then calls `module_exit()` again, and if that fails (it closes SPI first) sets the PWR pin low directly. Exit codes: 0 ok; 2 arguments; 3 input length (panel not touched); 4 the driver cannot load; 5 init; 6 timeout; 7 BUSY did not go low after `0x12`; 8 other error; 9 signal; 10 PWR not cut; 11 a timeout or a signal while the driver loads (PWR unknown). Codes 0 and 5 to 9 mean "PWR cut".
- **BUSY.** The driver polls the BUSY **level** every 5 ms (`ReadBusyH`), not an edge. Thus the end of a refresh (BUSY high again) cannot be lost, also if it comes immediately after the refresh command: this satisfies "a BUSY edge that arrives immediately after the refresh command is not lost" of card 3.2. The opposite risk is real: if the panel has not set BUSY low yet when the driver reads it, the unchanged driver takes "high" as "done" and sends power-off (`0x02`) during the refresh. The helper wraps `epdconfig.digital_read` (without a change to the file): after `0x12` it reads again for up to 200 ms until BUSY is low, and if BUSY never went low, it stops before `0x02` with exit code 7, sleep and PWR cut. A BUSY that stays low stops at the timeout (exit code 6).
- **FAST.** `--fast` replaces the one data byte after command `0x30` (`0x03` → `0x07`), through a wrapper of `send_data`. Default: off, the driver default (about 30.3 s; FAST about 15.3 s, [ADR-0009](0009-e6-format-hat-e.md#measured-on-the-panel)). tano can turn it on after the test with a correct power supply.
- **Adapter contract ([ADR-0012](0012-display-profile.md)).** `initialize()` starts no process and does not touch the panel: it checks that the interpreter, the helper, `/dev/spidev0.0` and `/dev/gpiochip0` exist, and names the missing ones (card 3.4 uses this for "a device without SPI"). `present()` rejects a frame that is not 192,000 bytes before it starts the helper, and rejects when the helper fails. The panel is in deep sleep with PWR cut after each present, also after a failure, because the helper does it. `sleep()` resolves at once when the last run confirmed the PWR cut; else (no present yet, a crash, a kill) it runs `power-off`, and rejects only if that run also could not cut PWR. A new process cannot send the deep sleep command without power on the panel, so `power-off` only cuts PWR (the import of `epdconfig` already sets PWR low, `gpiozero.LED` starts off). `dispose()` does nothing.
- **Process.** `spawn` with `shell: false`, `/usr/bin/python3 -I -B <helper>` (`-I`: no user site and no `PYTHON*` variables; `-B`: no `.pyc` files in the release folder), the fixed environment `PATH=/usr/bin:/bin` (no variable of the server goes to the helper), and the working folder `/tmp` (the GPIO library lgpio can write small files to its working folder; not verified on the Pi). The interpreter path is an option (default `/usr/bin/python3`).
- **Known deviation from rule 10.** The unchanged `epdconfig.py` runs the fixed shell command `cat /proc/cpuinfo | grep Raspberry` at import to find the board. The command is fixed text in a vendored file, it has no input from us, and the helper runs with the fixed `PATH`. We keep it to keep the official file unchanged. See the [threat model](../security/threat-model.md).
- **Panel check.** `node app/dist/panel-check.js [--fast]` in the release folder of the artifact runs the adapter once with a six-bar test frame and prints the time. It is a manual tool for tano, outside the server: it takes the SPI lock of the server (so it never runs while the server runs), refuses a refresh less than 180 s after the `last-refresh.json` of the server (the start-up rule of [ADR-0005](0005-refresh-coordinator.md)), and writes that file before its refresh (the start) and after it (the end). This is a **[PROPOSED]** exception to "only the coordinator has the adapter" (INV-015): it never runs together with the coordinator.
- **The server uses the adapter since card 3.4 (2026-12-06) [PROPOSED].** With `profile: "hat-e"` in the server configuration, the composition root gives the HAT (E) device to the coordinator ([ADR-0018](0018-phase-1-implementation-defaults.md), rows "Server profile hat-e", "HAT (E) start-up check" and "Panel preview file"). Before card 3.4, only the panel check used it.

## Consequences

- No native module for the panel and no `allowBuilds` entry. The Pi needs `python3` (3.9 or later; the Pi has 3.13.5), `python3-spidev`, `python3-gpiozero` and `python3-pil` ([pinout](../hardware/pinout.md#board-as-tested)).
- Each refresh starts a Python process (some seconds of CPU on the Pi 2, small compared to the 30 s refresh and the 180 s minimum).
- The `SpiPort` and `GpioPort` of the ADR-0012 code block are not used: `hatEDevice(options)` takes the options of the helper adapter.
- The tests on the PC run the real helper and the real driver files with fake `spidev`, `gpiozero` and Pillow modules ([ADR-0018](0018-phase-1-implementation-defaults.md), row "HAT (E) helper test"). The real panel is only on the Pi (checklist item 4).

## Open questions

- Does the panel set BUSY low within 200 ms of `0x12`? The 30 s refresh of the clock script of tano says that the driver sees BUSY low, but checklist item 4 confirms it with the helper (exit code 7 if not).
- FAST as the default: after the test with a correct power supply (card 0.2).
- The sha256 of `epdconfig.py` on the Pi (checklist item 4).
