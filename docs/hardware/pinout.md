# Pinout and wiring

> Source: the official driver `waveshareteam/e-Paper` (`epdconfig.py`, `epd7in3e.py`) and the [Waveshare 7.3" e-Paper HAT (E) wiki](https://www.waveshare.com/wiki/7.3inch_e-Paper_HAT_%28E%29_Manual).
> RFP §2.2 does not mention GPIO 18 or GPIO 7. The current driver uses them (see [review](../review-2026-12-04.md) F2).
> Make sure that the board orientation and voltage are correct before you energize it.

## Single list of pins for buttons (INV-009)

This is the **only** list of pins in the project. AGENTS.md, architecture.md and [ADR-0008](../adr/0008-buttons-and-reset.md) link to this list. They do not repeat it.

| Rule when the button configuration is saved | GPIO (BCM) | Reason |
|---|---|---|
| **Reject** (error, the configuration is not saved) | 7, 8, 9, 10, 11, 17, 18, 24, 25 | The HAT (E) or SPI0 uses them (table below) |
| **Warn** (the configuration is saved with a warning) | 2, 3, 14, 15 | 2 and 3: I²C, with fixed 1.8 kΩ pull-ups; 14 and 15: UART |

The **buttons are optional** (tano, 2026-12-04; at this time there is no button panel). When no buttons are configured, the server validates no pin and does not start `gpiomon` ([ADR-0008](../adr/0008-buttons-and-reset.md)).

## Pins that the HAT (E) uses

| Signal | GPIO (BCM) | Physical pin | Note |
|---|---|---|---|
| MOSI | 10 | 19 | SPI0 |
| SCLK | 11 | 23 | SPI0 |
| CE0 | 8 | 24 | Panel chip select |
| CE1 | 7 | 26 | The kernel takes it when SPI is on |
| MISO | 9 | 21 | Part of SPI0; do not use |
| DC | 25 | 22 | |
| RST | 17 | 11 | |
| BUSY | 24 | 18 | Active low |
| PWR | 18 | 12 | Panel power (current driver) |
| VCC | — | 1 or 17 (3.3 V) / 2 or 4 (5 V) | Depends on the board revision |
| GND | — | GND | |

Confirmed against `epdconfig.py` of the official driver ([ADR-0009](../adr/0009-e6-format-hat-e.md)): RST 17, DC 25, CS 8, BUSY 24, PWR 18; SPI mode 0 at 4 MHz.

## Physical connection

The HAT covers the 40-pin header. To wire buttons, there are two options:

1. Connect the HAT with its **9-pin PH2.0 cable**. Do not install it on the header. This keeps the header free.
2. Use a **stacking header**.

The decision comes with the button panel ([ADR-0008](../adr/0008-buttons-and-reset.md)).

## Buttons

**[PENDING]** → [ADR-0008](../adr/0008-buttons-and-reset.md). Optional: only if a button panel is installed. Suggested pins (free and without special functions): **GPIO 5, 6, 13, 26** (alternatives: 16, 20, 21). Connect each button to GND. `gpiomon` requests the internal pull-up from libgpiod v2.

| Button | GPIO (BCM) | Physical pin | Pull |
|---|---|---|---|
| B1 | 5 (suggested) | 29 | internal pull-up |
| B2 | 6 (suggested) | 31 | internal pull-up |
| B3 | 13 (suggested) | 33 | internal pull-up |
| B4 | 26 (suggested) | 37 | internal pull-up |

## Hardware to record in Phase 0

Measured on the Pi of tano, 2026-12-04.

| Item | Value |
|---|---|
| Pi 2 revision (v1.1 / v1.2) | Raspberry Pi 2 Model B Rev 1.1 (revision a21041, BCM2836 Cortex-A7, 4 cores, armv7l; CPU features include neon, vfpv4, idiva) |
| USB Wi-Fi adapter (model, AP support) | Realtek RTL8188CUS (0bda:8176), 2.4 GHz only, AP mode supported; NetworkManager 1.52.1 with dnsmasq-base 2.91, no hostapd |
| 7" LCD (model, DSI/HDMI interface, resolution) | Not detected: fb0 is vc4drmfb 1920x1080 16 bpp on HDMI-A-1 (an HDMI screen). **Not necessary any more (2026-12-06):** the HDMI LCD MVP is dropped; the HAT (E) is the MVP display ([ADR-0020](../adr/0020-e-ink-hat-e-is-the-mvp-display.md)) |
| 5 V power supply (measured current rating) | Not measured. `vcgencmd get_throttled` = `0x50000`: under-voltage and throttling occurred since boot. Use a better supply (2.5 A or more). 2026-12-06, after a restart of the Pi and the HAT (E) refreshes of items 4 and 5: `get_throttled` = `0x50000` again (bits 16 and 18: under-voltage and throttling occurred since that boot; bits 0 and 2: none at the time of the reading). Card 0.2 is done by owner decision |
| HAT (E) revision | — (not recorded yet; card 0.4). The HAT (E) is connected and the official driver operates it (2026-12-06, [Board as tested](#board-as-tested)) |
| Measured panel colors (`measuredRgb`) | — (not measured yet: card 0.5; until then `measuredRgb` = `nominalRgb`) |

### Software on the Pi (measured 2026-12-04)

- OS: Raspbian 13 "trixie" armhf.
- Kernel: `6.18.65+rpt-rpi-v7`.
- glibc 2.41. libstdc++ supports versions up to `GLIBCXX_3.4.33`.
- systemd 257 with cgroup v2. The memory controller is **off** (the controllers are `cpuset cpu io pids`). Card 2.2 uses `MemoryMax`: for this, add `cgroup_enable=memory` to `/boot/firmware/cmdline.txt`.
- RAM: 920 MB. Swap: 919 MB.
- Root file system: 6.8 GB, with 2.0 GB free.
- Node: not installed yet. **Changed (2026-12-06):** Node 22.23.5 is installed ([Board as tested](#board-as-tested)).
- libgpiod 2.2.1 (`gpiod` tools).
- SPI: on (`/dev/spidev0.0` and `/dev/spidev0.1`).
- avahi 0.8.
- systemd-timesyncd: synchronized.
- journald: default configuration.
- OpenSSL 3.5.9.

## Board as tested

Read on the Pi by tano on 2026-12-06 (cards 0.1 and 0.4). These are facts, not decisions. The MVP display is the HAT (E) ([ADR-0020](../adr/0020-e-ink-hat-e-is-the-mvp-display.md)).

| Item | Value |
|---|---|
| Board | Raspberry Pi 2 Model B Rev 1.1, revision `a21041` (BCM2836, Cortex-A7, ARMv7) |
| Operating system | Raspbian GNU/Linux 13 (trixie), `armv7l` |
| glibc | 2.41 (package `2.41-12+rpt1+deb13u5`) |
| RAM and swap | RAM 920 MiB, swap 919 MiB |
| SPI | `/dev/spidev0.0` and `/dev/spidev0.1`, group `spi` |
| GPIO | `/dev/gpiochip0` (and a `gpiochip4` link), group `gpio` |
| Groups of the user | `gpio`, `spi`, `i2c` |
| libgpiod tools | v2.2.1 |
| Node | **v22.23.5**, the official `linux-armv7l` binary, in `/opt/node-v22.23.5-linux-armv7l`, with the link `/opt/node` and the links `/usr/local/bin/node` and `/usr/local/bin/npm` |
| `libatomic1` | 14.2.0-19+rpi1 (installed; Node needs it) |
| HAT (E) driver | The official driver `waveshareteam/e-Paper`, cloned in `~/e-Paper`. The clock script of tano runs it every 3 min, with at least 180 s between refreshes |
| Python (for the HAT (E) helper, card 3.2) | `python3` 3.13.5 with `python3-spidev` and `python3-gpiozero` (the official driver runs with them; it also imports Pillow, `python3-pil`). These are requirements of the HAT (E) adapter ([ADR-0021](../adr/0021-hat-e-through-the-official-python-driver.md)): item 4 of the [checklist](checklist.md) checks them |
| Refresh time | Measured by tano on 2026-12-03: see [ADR-0009](../adr/0009-e6-format-hat-e.md#measured-on-the-panel) |
| Power supply | The Pi reported under-voltage before 2026-12-06. On 2026-12-06 tano stated that the supply is correct: card 0.2 is done by owner decision (current rating not measured) |

### Node version on the Pi

The Pi runs Node **22.23.5**. The repo pins **22.22.3** (`.nvmrc` and the armv7 image of `infra/armv7/`). Both are Node 22, and `engines.node` (`>=22.18.0 <23`) accepts 22.23.5. The [hardware checklist](checklist.md) accepts any Node 22 from 22.18.0 on the Pi **[PROPOSED]** ([ADR-0020](../adr/0020-e-ink-hat-e-is-the-mvp-display.md)). `/usr/local/bin/node` exists and is a link to `/opt/node/bin/node`; `/opt/node` is a link to the folder `/opt/node-v22.23.5-linux-armv7l`. `update.sh` and the systemd unit of card 1.41 assume this path; item 3 of the checklist verifies it (not done yet).
