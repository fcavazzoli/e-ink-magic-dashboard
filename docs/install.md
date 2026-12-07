# Install a device

This guide installs MagicDashboard on a Raspberry Pi 2 with the Waveshare 7.3" e-Paper HAT (E). You start with an empty SD card. At the end, you open the editor in a browser on a different computer on the same network, and the panel shows the active dashboard (card 2.15 of the [plan](plan.md)).

The guide uses the same commands as items 2 to 5 of the [hardware checklist](hardware/checklist.md). The checklist also has the checks for a release (rollback and restart). This guide does not repeat them.

## What is not built yet

Read this before you start. These parts of the device are not built yet. The guide uses a manual step in their place:

| Item | Status | What you do now |
|---|---|---|
| Wi-Fi onboarding and Wi-Fi change ([ADR-0007](adr/0007-onboarding-wifi.md)) | Pending | You set the network when you write the SD card, or you use Ethernet |
| Administration authentication and pairing ([ADR-0006](adr/0006-authentication-and-pairing.md)) | Pending | There is no login. Each computer that can open the editor can change the device. Use the device only on a trusted network |
| Visible IP address, host name and mDNS (card 2.12) | Not built | The device does not show its address. You use the host name that you set, or the IP address from your router |
| Updates from the editor ([ADR-0013](adr/0013-release-and-updates.md)) | Not built | You build the artifact on your computer and install it over SSH with `update.sh` |
| Release builds in CI | No CI | You build the artifact on your computer with Docker |
| Buttons ([ADR-0008](adr/0008-buttons-and-reset.md)) | Pending, optional | Not necessary. The editor and the API start each action |

## What you need

Hardware:

- A Raspberry Pi 2 Model B. The project tested only this board ([pinout, "Board as tested"](hardware/pinout.md#board-as-tested)).
- A Waveshare 7.3" e-Paper HAT (E), connected to the 40-pin header or with its cable ([pinout](hardware/pinout.md#physical-connection)).
- A microSD card. The tested Pi has a root file system of 6.8 GB.
- A 5 V power supply of 2.5 A or more. A weak supply causes under-voltage ([pinout](hardware/pinout.md#hardware-to-record-in-phase-0)).
- A network connection: Ethernet, or a USB Wi-Fi adapter. The Pi 2 has no Wi-Fi of its own.

A computer (macOS or Linux) with the tools of [docs/plugins.md, "What you need"](plugins.md#what-you-need): Git, Node.js 22.23.5, pnpm 11.29.0 and Docker. Docker must run, because the build of the artifact uses an armv7 container with emulation.

In this guide, replace `<pi>` with the host name of the Pi, `<user>` with the user name that you set in step 1, and `<name>` with the name of the artifact file without `.tar.gz` (for example `magicdashboard-0.0.0-6e2117b09531-armv7`).

## 1. Write the SD card

Write **Raspberry Pi OS (32-bit), Trixie** (armhf) to the SD card ([ADR-0010](adr/0010-os-platform-and-node.md)). Use Raspberry Pi Imager and follow the [Raspberry Pi documentation](https://www.raspberrypi.com/documentation/computers/getting-started.html). In the OS customization of Raspberry Pi Imager:

- Set the host name. This guide calls it `<pi>`.
- Set a user name and a password.
- Enable SSH.
- If you use Wi-Fi, set the Wi-Fi network and the country. The device cannot set Wi-Fi yet (ADR-0007).

The tested Pi runs Raspbian 13 (trixie) on `armv7l` with glibc 2.41. The Lite image (without a desktop) is enough: the device has no screen other than the panel.

Put the SD card in the Pi, connect the network and the power supply, and wait until the first boot ends.

## 2. Connect with SSH

On your computer:

```bash
ssh <user>@<pi>.local
```

The `.local` name comes from avahi, which Raspberry Pi OS includes. If the name does not work, find the IP address of the Pi in your router and use it.

## 3. Prepare the Pi

All the commands of this section are on the Pi.

Enable SPI, then restart the Pi. The panel uses SPI0 ([pinout](hardware/pinout.md#pins-that-the-hat-e-uses)):

```bash
sudo raspi-config nonint do_spi 0
sudo reboot
```

Connect again with SSH, then make sure that the devices and the groups exist:

```bash
ls -l /dev/spidev0.0 /dev/gpiochip0        # group spi and group gpio
getent group spi gpio                       # two lines
```

Install the packages that Node and the HAT (E) helper need ([ADR-0021](adr/0021-hat-e-through-the-official-python-driver.md)):

```bash
sudo apt update
sudo apt install libatomic1 python3-spidev python3-gpiozero python3-pil
/usr/bin/python3 --version                                 # Python 3.9 or later (the tested Pi: 3.13.5)
/usr/bin/python3 -I -c "import spidev, gpiozero, PIL; print('ok')"
```

### Install Node 22

The server needs the official Node 22 `linux-armv7l` binary from nodejs.org, not the Debian `nodejs` package (Debian trixie has Node 20) ([ADR-0010](adr/0010-os-platform-and-node.md)). The repository pins 22.23.5. The Pi can also use any Node 22 from 22.18.0 **[PROPOSED]** ([ADR-0020](adr/0020-e-ink-hat-e-is-the-mvp-display.md)). The systemd unit and `update.sh` start Node from `/usr/local/bin/node` **[PROPOSED]** (ADR-0018, row "systemd unit").

This installs the version and the SHA-256 that `infra/armv7/Dockerfile` uses:

```bash
cd /tmp
curl -fLO https://nodejs.org/dist/v22.23.5/node-v22.23.5-linux-armv7l.tar.gz
echo "02cd221808721481ba3edd8b51624a391b45357543b8144e6ff7aac35e1500ac  node-v22.23.5-linux-armv7l.tar.gz" | sha256sum -c
sudo tar -xzf node-v22.23.5-linux-armv7l.tar.gz -C /usr/local --strip-components=1 --no-same-owner \
  --exclude=CHANGELOG.md --exclude=LICENSE --exclude=README.md
rm node-v22.23.5-linux-armv7l.tar.gz
/usr/local/bin/node --version               # v22.23.5
```

If `sha256sum -c` does not give `OK`, stop: the file is not the file that the repository pins.

## 4. Build the artifact on your computer

On your computer, clone the repository and install the dependencies ([docs/plugins.md, "Set up the repository"](plugins.md#set-up-the-repository)):

```bash
git clone https://github.com/fcavazzoli/e-ink-magic-dashboard.git
cd e-ink-magic-dashboard
nvm use
pnpm install --frozen-lockfile
```

Build the artifact and check it (Docker must run; the first run takes some minutes because of the emulation):

```bash
pnpm artifact:armv7
pnpm artifact:armv7:check
```

`pnpm artifact:armv7` writes `artifacts/<name>.tar.gz` and `artifacts/<name>.tar.gz.sha256`. The artifact contains the server, the built editor, the production dependencies for armv7, `infra/update/update.sh` and the systemd unit `infra/systemd/magicdashboard.service`. It does not contain Node. A version that ends in `-dirty` comes from a working tree with changes: for a device, build from a clean checkout.

Optional, and slow: `pnpm install:check` installs the artifact in an armv7 container with systemd and tries a rollback.

Copy the two files to the Pi:

```bash
scp artifacts/<name>.tar.gz artifacts/<name>.tar.gz.sha256 <user>@<pi>.local:/tmp/
```

## 5. Write the configuration

The server reads `/etc/magicdashboard/config.json` in production (ADR-0018, rows "Server configuration" and "Configuration fields"). The file is a strict JSON object: an unknown field stops the server, and `update.sh` stops with exit code 1. In production, `bindHost`, `allowedHosts` and `dataDir` have no default.

| Field | Value in this guide | Why |
|---|---|---|
| `port` | `8080` | The port of the editor and the API |
| `bindHost` | `"0.0.0.0"` | The server listens on all the network interfaces, so a different computer can connect. With `127.0.0.1`, only the Pi itself can connect |
| `allowedHosts` | `"localhost"`, `"127.0.0.1"`, `"<pi>.local"` | The server accepts a request only when its `Host` header is in this list. `update.sh` checks the health on `127.0.0.1`, so keep it. Add each name or IP address that you type in the browser |
| `dataDir` | `"/var/lib/magicdashboard"` | The store, the image cache and `frame.png`. `update.sh` makes this folder for the user `magicdashboard` |
| `profile` | `"file"` first, then `"hat-e"` in step 8 | `file` writes the frame to `frame.png`; `hat-e` sends it to the panel |
| `simulateHatE` | `false` | Only for the profile `file` |

The profile `hat-e` has two more optional fields: `python` (default `/usr/bin/python3`) and `hatEFast` (default `false`, the refresh of the driver default).

On the Pi, write the file with the profile `file`:

```bash
sudo mkdir -p /etc/magicdashboard
sudo tee /etc/magicdashboard/config.json >/dev/null <<'JSON'
{ "port": 8080, "bindHost": "0.0.0.0", "allowedHosts": ["localhost", "127.0.0.1", "<pi>.local"], "dataDir": "/var/lib/magicdashboard", "profile": "file", "simulateHatE": false }
JSON
```

To open the editor with the IP address of the Pi, also add that address to `allowedHosts`, for example `"192.168.1.50"`. A router can give the Pi a different address later. Then the editor does not open with the new address until you add it.

Why `file` first: with `hat-e`, the server stops at start-up if the panel check fails. Then `update.sh` rolls back, and on the first installation there is no previous release, so the service stays stopped. With `file`, you get to the editor first.

## 6. Install the release

On the Pi:

```bash
cd /tmp && sha256sum -c <name>.tar.gz.sha256
tar -xzf <name>.tar.gz <name>/infra/update/update.sh
sudo sh /tmp/<name>/infra/update/update.sh /tmp/<name>.tar.gz; echo "exit $?"
```

`update.sh` ([ADR-0013](adr/0013-release-and-updates.md), ADR-0018 rows "Installation layout" and "update.sh") does these steps:

- It verifies the checksum, and that `/usr/local/bin/node`, the groups `spi` and `gpio` and the config file exist.
- It extracts the release to `/opt/magicdashboard/releases/<name>/`.
- It makes the system user `magicdashboard` (no shell, groups `spi` and `gpio`) and the data folder.
- It copies the data folder to `/opt/magicdashboard/backups/`, runs the migration, and points `/opt/magicdashboard/current` to the new release.
- It installs the unit of the release (`infra/systemd/magicdashboard.service`) to `/etc/systemd/system/magicdashboard.service`, enables it and starts it.
- It waits at most 60 s for `GET /api/health` to give `200`.

The last line is `update.sh: <name> is installed and healthy`, and the exit code is 0. Its messages are also in `/opt/magicdashboard/update.log`: `sudo tail -n 40 /opt/magicdashboard/update.log`.

| Exit code | Meaning |
|---|---|
| 0 | The release is installed and healthy |
| 1 | Nothing changed (bad argument, checksum, missing group, config, data folder of another owner, another update runs). Read the message |
| 2 | The migration failed: rolled back |
| 3 | The health check failed: rolled back. On the first installation, the service stays stopped |
| 4 | The rollback did not complete: read the messages, and repair the device |

Make sure that the service runs:

```bash
systemctl is-enabled magicdashboard; systemctl is-active magicdashboard   # enabled, active
curl -i http://127.0.0.1:8080/api/health                                 # 200
ps -o user,pid,args -C node                                              # user magicdashboard
```

The service starts again after each restart of the Pi.

## 7. Open the editor

On your computer, open `http://<pi>.local:8080/` in a browser. The editor shows the dashboards of the device. With the profile `file`, the panel does not change yet.

If the browser cannot connect:

- `curl -i http://127.0.0.1:8080/api/health` on the Pi must give `200`. If not, read `journalctl -u magicdashboard -b`.
- If the server answers `403` with `forbidden_host`, the name or the IP address of the URL is not in `allowedHosts`. Add it, then run `sudo systemctl restart magicdashboard` (first read the caution in step 8 if the profile is `hat-e`).
- `bindHost` must be `0.0.0.0`, not `127.0.0.1`.

## 8. Show the dashboard on the panel

These steps are the steps of item 5 of the [hardware checklist](hardware/checklist.md#server-with-the-profile-hat-e). Nothing else may use the panel: stop each other program that uses it, and wait 180 s after its last refresh. The server cannot see the refreshes of a different program.

On the Pi, make sure that the service user can use the panel:

```bash
sudo -u magicdashboard test -r /dev/spidev0.0 -a -w /dev/spidev0.0 -a -r /dev/gpiochip0 -a -w /dev/gpiochip0 && echo "devices ok"
sudo -u magicdashboard /usr/bin/python3 -I -B /opt/magicdashboard/current/app/node_modules/@magicdashboard/display/python/hat_e_helper.py check; echo "exit $?"   # exit 0, no output
```

Keep a copy of the config, set the profile `hat-e`, and restart the service:

```bash
sudo cp -p /etc/magicdashboard/config.json /etc/magicdashboard/config.json.file-profile
sudo /usr/local/bin/node -e "const fs = require('node:fs'); const f = '/etc/magicdashboard/config.json'; const c = JSON.parse(fs.readFileSync(f, 'utf8')); c.profile = 'hat-e'; fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n');"
sudo cat /etc/magicdashboard/config.json                     # "profile": "hat-e"
sudo systemctl restart magicdashboard
sleep 15 && curl -i http://127.0.0.1:8080/api/health          # 200
journalctl -u magicdashboard -b --no-pager | grep -e 'HAT (E)' -e 'did not start' -e 'coordinator started'
```

The first refresh comes at most 180 s after the last refresh of the panel, plus 10 s, and the refresh takes about 35 s. To see it in the journal (Ctrl+C stops only `journalctl`):

```bash
journalctl -u magicdashboard -f | grep --line-buffered -e 'present started' -e 'present done' -e 'present failed' -e 'display asleep'
```

The panel shows the active dashboard. In the editor, the preview profile `hat-e` shows the same frame with the 6 panel colors.

If the service does not start, `journalctl -u magicdashboard -b` has `The server did not start: HAT (E) adapter: …` and the reason:

- `missing /dev/spidev0.0`: enable SPI (step 3) and restart the Pi.
- `not accessible for this user`: `id magicdashboard` must show the groups `spi` and `gpio`.
- `a Python module of the driver is missing`: install the Debian packages that the message names.

**Caution:** a stop or a restart of the service during a refresh cuts the refresh. The panel goes to sleep, but it shows an incomplete image. Before each `systemctl restart` or `stop`, and before each `update.sh` (it stops the service), wait for `display asleep` in the journal after the last `present started` (the orderly shutdown is card 2.2).

To go back to the profile `file`, first wait for `display asleep` (see the caution above). Then put the copy back: `sudo cp -p /etc/magicdashboard/config.json.file-profile /etc/magicdashboard/config.json`, and run `sudo systemctl restart magicdashboard`. The panel keeps its last image.

## Install an update

Build a new artifact (step 4), copy it to the Pi, and run step 6 again with the new `<name>`. With the profile `hat-e`, first wait for `display asleep` in the journal after the last `present started`: `update.sh` stops the service, and a stop during a refresh cuts it (step 8). Do not write the config again. If the new release fails, `update.sh` puts the previous release and the data folder back (exit code 2 or 3). The checklist ([Installation on the Pi](hardware/checklist.md#installation-on-the-pi)) has the steps to test a rollback.

## Security

- The API has no authentication yet ([ADR-0006](adr/0006-authentication-and-pairing.md) is pending). With `bindHost` `0.0.0.0`, each computer on the network can change the device. Use the device only on a trusted network, or stop the service when you do not use it: `sudo systemctl disable --now magicdashboard`. Each `update.sh` run enables and starts the service again: after an update, disable it again.
- The server runs as the user `magicdashboard`, not as root. Only `update.sh` runs as root, and only when you start it over SSH.
