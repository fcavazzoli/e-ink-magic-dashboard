# Hardware checklist

Manual checks on the Raspberry Pi that tests on the PC cannot do. Card 3.3 of the [plan](../plan.md) makes this the checklist for each release. Each card that adds an item gives the card number.

| # | Check | How to do it | Expected result | Card |
|---|---|---|---|---|
| 1 | The server uses the kernel boot id, and the boot id does not change when the process restarts | Run `cat /proc/sys/kernel/random/boot_id`. Write down the `bootId` that the server uses: from card 1.24, the `bootId` field of the start-up log line; before card 1.24, run `node --input-type=module -e "import('./dist/index.js').then((m) => { const c = m.createSystemClock({ timeSync: { isSynced: () => true } }); console.log(c.bootId(), c.monotonicNow()); })"` in `apps/server` (after `pnpm turbo build`), and run `cat /proc/uptime` immediately after. Restart the server process (not the Pi) and write down the server `bootId` again. Then reboot the Pi and do all the steps again | Before the reboot, the two server values are the same and equal to `/proc/sys/kernel/random/boot_id`. After the reboot, the server value is different and equal to the new `/proc/sys/kernel/random/boot_id`. `monotonicNow()` / 1000 is less than 1 s from the first number of `/proc/uptime`. Thus the cooldown continues after a restart of the process ([ADR-0005](../adr/0005-refresh-coordinator.md), start-up rule) | 1.5 |
| 2 | The armv7 artifact starts on the Pi, `GET /api/health` responds and `/` serves the editor. **Status: partly done (2026-12-06, tano).** The container part of card 1.39 passes (`pnpm artifact:armv7:check`). On the Pi, the artifact `magicdashboard-0.0.0-6e2117b09531-armv7` was installed with `update.sh` (item 3) instead of the manual steps: Node v22.23.5 from `/usr/local/bin/node`, `sha256sum -c` gave `OK`, and `/api/health` gave `{"status":"ok"}`. Not checked yet: `/` with the CSP header, the editor in the browser of the PC, and the rasterizer command | Do the steps in [Artifact on the Pi](#artifact-on-the-pi) | `node --version` gives a Node 22 version from `v22.18.0` (the range of `engines.node`, **[PROPOSED]** ([ADR-0020](../adr/0020-e-ink-hat-e-is-the-mvp-display.md)); for example `v22.22.3` of `.nvmrc`; the Pi of tano runs `v22.23.5`, [pinout](pinout.md#board-as-tested)); `sha256sum -c` gives `OK`; the server writes no error; `curl` of `/api/health` gives `200` and `{"status":"ok"}`; `curl` of `/` gives `200` with the header `content-security-policy: default-src 'self'; ...`; the rasterizer command gives `"arch":"arm"` and `"first":[255,0,0,255]`; the browser of the PC shows the editor | 1.39 |
| 3 | `update.sh` installs a release with the systemd unit, rolls back a release that fails, and the service starts after a Pi restart as the user `magicdashboard` in the groups `spi` and `gpio`. **Status: partly done (2026-12-06, tano).** The container part of card 1.41 passes (`pnpm install:check`). On the Pi, the first installation of `magicdashboard-0.0.0-6e2117b09531-armv7` ended with `is installed and healthy` and exit code 0; `current` points to that release; the unit is `enabled` and `active`; `/api/health` gave `{"status":"ok"}`; the server runs as `magicdashboard` (uid 999) from `/usr/local/bin/node`, in the groups `spi` and `gpio`. Not done yet: the restart of the Pi and the update with a broken migration. Do item 2 first | Do the steps in [Installation on the Pi](#installation-on-the-pi) | The first `update.sh` ends with `is installed and healthy` and exit code 0; `systemctl is-enabled magicdashboard` gives `enabled`; after `sudo reboot`, `curl` of `/api/health` gives `200` without a manual step; `ps` shows the server as `magicdashboard`, and `id magicdashboard` shows the groups `spi` and `gpio`; the update with a broken migration ends with exit code 2, `readlink /opt/magicdashboard/current` gives the first release, `diff -r` of the data folder and the copy gives no difference other than `frame.png`, `snapshots.json` and `last-refresh.json`, and `/api/health` gives `200` | 1.41 |
| 4 | The HAT (E) adapter (the Python helper with the official driver, started from Node) operates the panel, and the refresh time through the helper is recorded. **Status: done (2026-12-06, tano)** on the artifact `magicdashboard-0.0.0-6e2117b09531-armv7`, run as `magicdashboard`: the modules load; the sha256 of `epd7in3e.py` (`8fcb4d2c…`) and `epdconfig.py` (`e53e361f…`) in the artifact are equal to the copies in `~/e-Paper` on the Pi; the panel shows the six bars; driver default: `The refresh took 35.5 s`, exit 0; `--fast`: `20.4 s`, exit 0; a run at once after it was refused (`Try again in 175 s`, exit 1, nothing sent). The Pi still reports under-voltage (card 0.2), so the times can change with a correct power supply. Cards 0.8 and 3.2 ([ADR-0021](../adr/0021-hat-e-through-the-official-python-driver.md)). Do item 2 first (the artifact on the Pi) | Do the steps in [HAT (E) panel check](#hat-e-panel-check) | The modules load; the sha256 of `epdconfig.py` on the Pi is `e53e361f5061b3a62ca143001e20afc530593035556addd57ecd4dbf815ec9f3` (else write the Pi value here and compare the two files); `panel-check` ends with `OK. The refresh took <n> s` and exit code 0; the panel shows six bars (black, white, yellow, red, blue, green from left to right); `<n>` is about 30–35 s with the driver default and about 15–19 s with `--fast` (the clock of tano measured about 30.3 s and 15.3 s for the refresh only, [ADR-0009](../adr/0009-e6-format-hat-e.md#measured-on-the-panel)); a second run within 180 s is refused and sends nothing | 0.8, 3.2 |

## Artifact on the Pi

The steps of item 2 (card 1.39). They are the same steps that `pnpm artifact:armv7:check` does in the armv7 container ([ADR-0018](../adr/0018-phase-1-implementation-defaults.md), row "armv7 artifact check"). The installation with `update.sh`, rollback and a systemd unit is card 1.41 ([Installation on the Pi](#installation-on-the-pi)): these steps are manual and only for item 2. Stop the manual server before you do item 3. Replace `<version>` with the version in the file name, and `<pi>` with the host name of the Pi.

On the PC, in the repo root (Docker must run):

```bash
pnpm artifact:armv7
pnpm artifact:armv7:check
scp artifacts/magicdashboard-<version>-armv7.tar.gz artifacts/magicdashboard-<version>-armv7.tar.gz.sha256 <pi>.local:/tmp/
```

On the Pi (an official Node 22 `linux-armv7l` binary, 22.18.0 or later, is installed, card 0.1; the artifact does not contain Node). **Changed (2026-12-06):** before, this item required exactly 22.22.3. The Pi runs 22.23.5, and `engines.node` (`>=22.18.0 <23`) accepts it ([ADR-0020](../adr/0020-e-ink-hat-e-is-the-mvp-display.md), [PROPOSED]):

```bash
node --version                                    # v22.x, 22.18.0 or later (for example v22.23.5)
ldconfig -p | grep libatomic.so.1                 # Node needs it; if missing: sudo apt install libatomic1
cd /tmp && sha256sum -c magicdashboard-<version>-armv7.tar.gz.sha256
sudo mkdir -p /opt/magicdashboard/releases /etc/magicdashboard
sudo tar -xzf magicdashboard-<version>-armv7.tar.gz -C /opt/magicdashboard/releases
# The data folder and the lock folder of production. /run is cleared at each boot (card 1.41 gives a systemd RuntimeDirectory).
sudo install -d -o "$USER" -g "$USER" /var/lib/magicdashboard /run/magicdashboard
sudo tee /etc/magicdashboard/config.json >/dev/null <<'JSON'
{ "port": 8080, "bindHost": "0.0.0.0", "allowedHosts": ["localhost", "127.0.0.1", "<pi>.local"], "dataDir": "/var/lib/magicdashboard", "profile": "file", "simulateHatE": false }
JSON
cd /opt/magicdashboard/releases/magicdashboard-<version>-armv7
NODE_ENV=production node app/dist/main.js         # as your user, not root; stop it with Ctrl+C
```

In a second SSH terminal on the Pi:

```bash
curl -i http://127.0.0.1:8080/api/health
curl -sI http://127.0.0.1:8080/ | grep -i -e '^HTTP' -e content-security-policy
cd /opt/magicdashboard/releases/magicdashboard-<version>-armv7/app
node --input-type=module -e "const { resvgRasterize } = await import('@magicdashboard/renderer/resvg'); const p = resvgRasterize('<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"40\" height=\"20\"><rect width=\"40\" height=\"20\" fill=\"#ff0000\"/><text x=\"2\" y=\"15\" font-family=\"Inter\" font-size=\"12\">Ag</text></svg>', 40, 20); console.log(JSON.stringify({ arch: process.arch, first: [...p.slice(0, 4)] }))"
```

On the PC, open `http://<pi>.local:8080/` in a browser. The API has no authentication yet ([ADR-0006](../adr/0006-authentication-and-pairing.md) is pending): stop the server with Ctrl+C after the check. Write the result and the date in item 2.

## Installation on the Pi

The steps of item 3 (card 1.41). They are the steps that `pnpm install:check` does in the armv7 container with systemd ([ADR-0018](../adr/0018-phase-1-implementation-defaults.md), rows "update.sh" and "Installation check"). Replace `<name>` with the file name without `.tar.gz` (`magicdashboard-<version>-armv7`), and `<pi>` with the host name of the Pi. The same commands install the first release and each update.

Preconditions on the Pi: a Node 22 from 22.18.0 **[PROPOSED]** ([ADR-0020](../adr/0020-e-ink-hat-e-is-the-mvp-display.md)) in `/usr/local/bin/node` (`/usr/local/bin/node --version` gives `v22.x`, 22.18.0 or later; on the Pi of tano it is a link to `/opt/node/bin/node`, and `/opt/node` is a link to the folder of the official 22.23.5, `/opt/node-v22.23.5-linux-armv7l`, 2026-12-06, [pinout](pinout.md#board-as-tested)). The unit and `update.sh` assume this path [PROPOSED]: no card fixes it yet. If `command -v node` gives a different path, install an official Node 22 `linux-armv7l` tarball again, for example `sudo tar -xzf node-v22.22.3-linux-armv7l.tar.gz -C /usr/local --strip-components=1`, or write the path in this item and change `NODE` of `update.sh` and `ExecStart` of the unit before the check; the groups `spi` and `gpio` exist (`getent group spi gpio`); the manual server of item 2 is stopped.

On the PC, in the repo root (Docker must run):

```bash
pnpm artifact:armv7
pnpm install:check
scp artifacts/<name>.tar.gz artifacts/<name>.tar.gz.sha256 <pi>.local:/tmp/
```

On the Pi, the first time only, write the config (the server reads it in production; `allowedHosts` must contain `127.0.0.1`, because `update.sh` checks `/api/health` on it). The data folder is made by `update.sh` for the user `magicdashboard`:

```bash
sudo mkdir -p /etc/magicdashboard
sudo tee /etc/magicdashboard/config.json >/dev/null <<'JSON'
{ "port": 8080, "bindHost": "0.0.0.0", "allowedHosts": ["localhost", "127.0.0.1", "<pi>.local"], "dataDir": "/var/lib/magicdashboard", "profile": "file", "simulateHatE": false }
JSON
sudo rm -rf /var/lib/magicdashboard /run/magicdashboard   # only the test data of item 2 (owned by your user); update.sh makes the folder for the service user
```

On the Pi, to install (first installation and each update):

```bash
cd /tmp && sha256sum -c <name>.tar.gz.sha256
tar -xzf <name>.tar.gz <name>/infra/update/update.sh
sudo sh /tmp/<name>/infra/update/update.sh /tmp/<name>.tar.gz; echo "exit $?"
readlink /opt/magicdashboard/current                 # releases/<name>
systemctl is-enabled magicdashboard; systemctl is-active magicdashboard
curl -i http://127.0.0.1:8080/api/health
ps -o user,pid,args -C node; id magicdashboard        # user magicdashboard; groups spi and gpio
```

If the SSH connection stops during the update, `update.sh` continues to the end (the update or the rollback). Its messages and the messages of the migration are also in `/opt/magicdashboard/update.log`: `sudo tail -n 40 /opt/magicdashboard/update.log`. A data folder that exists must belong to the user `magicdashboard`, else `update.sh` stops with exit code 1 and changes nothing.

Restart the Pi (`sudo reboot`), then without a manual step: `curl -i http://127.0.0.1:8080/api/health` gives `200`, and `ps` again shows `magicdashboard`.

The rollback after a migration that fails. Make a broken copy of the installed release on the Pi (only for this check; it never goes to a release) and install it:

```bash
cd /tmp && rm -rf broken && mkdir broken && tar -xzf <name>.tar.gz -C broken
b=<name>-broken && mv broken/<name> broken/$b
printf '%s\n' "import { writeFileSync } from 'node:fs'; if (process.argv[2] === '--print-paths') { await import('./migrate-real.js'); } else { writeFileSync('/var/lib/magicdashboard/dashboards.json', 'broken'); process.exitCode = 3; }" > migrate-broken.js
mv broken/$b/app/dist/migrate.js broken/$b/app/dist/migrate-real.js && mv migrate-broken.js broken/$b/app/dist/migrate.js
tar --owner=0 --group=0 -czf $b.tar.gz -C broken $b && sha256sum $b.tar.gz > $b.tar.gz.sha256
sudo sh /tmp/<name>/infra/update/update.sh /tmp/$b.tar.gz; echo "exit $?"        # exit 2
readlink /opt/magicdashboard/current                                             # releases/<name>
sudo systemctl stop magicdashboard
sudo sh -c "diff -r /var/lib/magicdashboard \"\$(ls -1dt /opt/magicdashboard/backups/$b-*/data | head -n 1)\""   # only frame.png, snapshots.json, last-refresh.json can differ
sudo systemctl start magicdashboard && sleep 15 && curl -i http://127.0.0.1:8080/api/health
rm -rf /tmp/broken /tmp/$b.tar.gz /tmp/$b.tar.gz.sha256
```

The API has no authentication yet ([ADR-0006](../adr/0006-authentication-and-pairing.md) is pending), and with `bindHost` `0.0.0.0` the service now runs at each boot: use the Pi only on a trusted network, or stop and disable it after the check (`sudo systemctl disable --now magicdashboard`). Write the result and the date in item 3.

## HAT (E) panel check

The steps of item 4 (cards 0.8 and 3.2). They run the adapter of card 3.2 once, outside the server, with a test frame ([ADR-0018](../adr/0018-phase-1-implementation-defaults.md), row "HAT (E) panel check"). The server does not use the HAT (E) yet (card 3.4). Replace `<name>` with the release folder of item 2 (`magicdashboard-<version>-armv7`).

Preconditions on the Pi: the user is in the groups `spi` and `gpio`; a correct power supply (card 0.2), else write "under-voltage" next to the time.

```bash
# 1. Nothing else may use the panel: stop the clock script of tano, and the server of item 2 or 3 if it runs.
pkill -f epaper_clock.py; pgrep -af epaper_clock.py          # no output
sudo systemctl stop magicdashboard 2>/dev/null || true
# 2. Wait at least 180 s after the last refresh of the clock script (the panel needs 180 s between refreshes).
sleep 180
# 3. Run as the owner of the data folder: magicdashboard after item 3, your user after item 2 only.
#    systemd removes /run/magicdashboard (the lock folder) when the service stops: make it again for that user.
RUNAS=$(stat -c %U /var/lib/magicdashboard); echo "$RUNAS"
sudo install -d -o "$RUNAS" -g "$RUNAS" -m 0750 /run/magicdashboard
# 4. The Python requirements of the helper (ADR-0021).
/usr/bin/python3 --version                                    # Python 3.9 or later (the Pi: 3.13.5)
/usr/bin/python3 -I -c "import spidev, gpiozero, PIL; print('ok')"
cd /opt/magicdashboard/releases/<name>
sha256sum app/node_modules/@magicdashboard/display/python/waveshare_epd/*.py ~/e-Paper/RaspberryPi_JetsonNano/python/lib/waveshare_epd/epd7in3e.py ~/e-Paper/RaspberryPi_JetsonNano/python/lib/waveshare_epd/epdconfig.py
# 5. One refresh with the driver default, then (after 180 s) one with FAST.
sudo -u "$RUNAS" env NODE_ENV=production node app/dist/panel-check.js; echo "exit $?"
sleep 180
sudo -u "$RUNAS" env NODE_ENV=production node app/dist/panel-check.js --fast; echo "exit $?"
# 6. A run at once after it must be refused (exit 1, "Try again in ... s").
sudo -u "$RUNAS" env NODE_ENV=production node app/dist/panel-check.js; echo "exit $?"
```

`panel-check` reads the server config (`/etc/magicdashboard/config.json` with `NODE_ENV=production`) for the data folder, takes the SPI lock of the server in `/run/magicdashboard` (it stops with a message if the server runs), and writes `last-refresh.json` in the data folder before its refresh (the start) and after it (the end), so the server also waits 180 s. On a new data folder it also writes `meta.json` (the server store). Ctrl+C during the refresh does not stop it at once: it waits until the panel sleeps and PWR is cut, then it exits. The user of step 3 must be in the groups `spi` and `gpio` (`magicdashboard` is, card 1.41). It does not know about the clock script: step 1 and step 2 are necessary. The helper runs in `/tmp` (the GPIO library can write small files to its working folder). If the helper fails, `panel-check` prints the reason (for example `BUSY did not go low after the refresh command`) and exit code 1; the panel is put to sleep and PWR is cut also then. Write the two times, the exit codes, the `epdconfig.py` hashes and the date in item 4. After the check, start the clock script again if you want it.
