# Vendored Waveshare driver files (card 3.2)

The HAT (E) helper (`../hat_e_helper.py`) operates the panel through these official driver files ([ADR-0021](../../../../docs/adr/0021-hat-e-through-the-official-python-driver.md)). They are copies **without changes**: the bytes on the SPI wire are the bytes of the official driver. Do not edit them. The helper adds the timeout, the BUSY check, the FAST option and the PWR cut around them, without a change to these files.

| File | Source | sha256 |
|---|---|---|
| `epd7in3e.py` | `waveshareteam/e-Paper`, `RaspberryPi_JetsonNano/python/lib/waveshare_epd/epd7in3e.py` (header: V1.0, 2022-10-20) | `8fcb4d2c0d9e30444463ec93854d7ae270548167042c698a018ed6c61cb3add6` |
| `epdconfig.py` | `waveshareteam/e-Paper`, `RaspberryPi_JetsonNano/python/lib/waveshare_epd/epdconfig.py` (header: V1.2, 2022-10-29) | `e53e361f5061b3a62ca143001e20afc530593035556addd57ecd4dbf815ec9f3` |

- Copied on 2026-12-06. The sha256 of `epd7in3e.py` is equal to the sha256 of the driver file in `~/e-Paper` on the Pi of tano (the driver of the card 0.6 fixture, `../../src/hat-e/__fixtures__/README.md`), which operates the panel through the clock script of tano.
- The sha256 of `epdconfig.py` on the Pi is not recorded yet: item 4 of the [hardware checklist](../../../../docs/hardware/checklist.md) compares it.
- `__init__.py` is ours (the upstream package also has one): `epd7in3e.py` imports `from . import epdconfig`.
- License: MIT-style permission notice of the Waveshare team, in the header of each file and in `LICENSE`.

## Facts about the files that the helper must handle

- `epd7in3e.py` imports Pillow (`PIL`) at the top, but the helper never calls `getbuffer`. The Pi has `python3-pil`; the Mac test injects a stub.
- At import, `epdconfig.py` runs the fixed shell command `cat /proc/cpuinfo | grep Raspberry` to find the board. The Node adapter starts the helper with the fixed environment `PATH=/usr/bin:/bin`, so `cat` and `grep` are found.
- At import, `epdconfig.py` makes the `gpiozero` outputs RST, DC and PWR. `gpiozero.LED` starts **off**, so the import itself sets PWR low.
- `ReadBusyH` polls the BUSY level every 5 ms with no timeout.
- `init()` writes `0x03` to register `0x30` (the driver default refresh mode).
- `sleep()` sends `0x07 0xA5`, waits 2 s and calls `module_exit()`, which closes SPI first and then sets RST, DC and PWR low.
