# HAT (E) driver fixture (card 0.6)

These files are the reference for the HAT (E) encoding. Card 3.1 (`../driver-fixture.test.ts`) compares `packNibbles` with them.

## Provenance

| Item | Value |
|---|---|
| Date | 2026-12-06 |
| Machine | The Raspberry Pi of the project (owner: tano), with no panel operation |
| Driver | `~/e-Paper/RaspberryPi_JetsonNano/python/lib/waveshare_epd/epd7in3e.py` from `waveshareteam/e-Paper` |
| Driver sha256 | `8fcb4d2c0d9e30444463ec93854d7ae270548167042c698a018ed6c61cb3add6` |
| Python, Pillow | 3.13.5, 11.1.0 |
| Function | `EPD.getbuffer(image)` of the driver, with a stub `epdconfig` module: the script does not claim GPIO pins and does not use SPI |
| Script | `make_fixture.py` (in this folder) |

## Files

| File | Content | sha256 |
|---|---|---|
| `pixels.png` | 800×480 RGB. Pixel (x, y) is `color[(x + y) % 6]`, in the order black, white, yellow, red, blue, green (the nominal RGB of the driver palette) | `094a8a1df532a6d66bda7d12dc4a3ea8f0bd5295307c63b0d56ee0a62a4544a9` |
| `pixels.bin` | The 192,000 bytes of `getbuffer(pixels.png)`. First bytes: `01 23 56 01 23 56` | `21dc0ab85f53a18efad4b797efe08d69c75c3a9285170d08de1a0eb2a4b0f03f` |
| `gradient.png` | 800×480 RGB gradient: `(x·255/799, y·255/479, 128)` | `db772955532bf1ab95290548b3ffd764f0cf060a5a9de7462b217d5d54c7002a` |
| `fixture.json` | The output of the script: versions, the driver hash, and the size, sha256 and first 16 bytes of each `.bin` | — |
| `make_fixture.py` | The script that made the files | `c6f9da0a61e6a7d16b835355a91991b6260181f63caed5dde13b7fb7b39913a0` |

`gradient.bin` (the bytes of `getbuffer(gradient.png)`, sha256 `e4b816b4181054bbf33cf3a160eb0f1074e334d5a5ae8dc72bea50088e0bff1a` in `fixture.json`) is not in the repository. It is the Floyd–Steinberg result of Pillow `quantize`. Our `toPalette` follows ADR-0016 (direct mapping and diffusion in linear RGB), so it does not give the same bytes, and no test uses the file (ADR-0009, Decision 1: the encoder test is indices → bytes). The test uses `gradient.png` only to check that `toPalette` dithers it with the 6 panel codes.

## How to make the files again

On a machine with the official driver at the path above, Python 3 and Pillow (no panel and no SPI are necessary):

```bash
mkdir -p ~/magicdashboard-fixture
python3 make_fixture.py        # writes the PNG, BIN and fixture.json files to ~/magicdashboard-fixture
```

Compare the sha256 of each new file with the table above. A different `pixels.bin` means that the driver packs differently: stop and examine the driver before you change `packNibbles` (ADR-0009).

## License

We made these files: the images, the bytes and `make_fixture.py` are ours, under the license of this repository. The driver is not copied here. `pnpm licenses:check` checks only `assets/` folders, so it does not apply to this folder.
