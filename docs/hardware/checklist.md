# Hardware checklist

Manual checks on the Raspberry Pi that tests on the PC cannot do. Card 3.3 of the [plan](../plan.md) makes this the checklist for each release. Each card that adds an item gives the card number.

| # | Check | How to do it | Expected result | Card |
|---|---|---|---|---|
| 1 | The server uses the kernel boot id, and the boot id does not change when the process restarts | Run `cat /proc/sys/kernel/random/boot_id`. Write down the `bootId` that the server uses: from card 1.24, the `bootId` field of the start-up log line; before card 1.24, run `node --input-type=module -e "import('./dist/index.js').then((m) => { const c = m.createSystemClock({ timeSync: { isSynced: () => true } }); console.log(c.bootId(), c.monotonicNow()); })"` in `apps/server` (after `pnpm turbo build`), and run `cat /proc/uptime` immediately after. Restart the server process (not the Pi) and write down the server `bootId` again. Then reboot the Pi and do all the steps again | Before the reboot, the two server values are the same and equal to `/proc/sys/kernel/random/boot_id`. After the reboot, the server value is different and equal to the new `/proc/sys/kernel/random/boot_id`. `monotonicNow()` / 1000 is less than 1 s from the first number of `/proc/uptime`. Thus the cooldown continues after a restart of the process ([ADR-0005](../adr/0005-refresh-coordinator.md), start-up rule) | 1.5 |
| 2 | The armv7 artifact starts on the Pi, `GET /api/health` responds and `/` serves the editor. **Status: partly done (2026-12-06, tano).** The container part of card 1.39 passes (`pnpm artifact:armv7:check`). On the Pi, the artifact `magicdashboard-0.0.0-6e2117b09531-armv7` was installed with `update.sh` (item 3) instead of the manual steps: Node v22.23.5 from `/usr/local/bin/node`, `sha256sum -c` gave `OK`, and `/api/health` gave `{"status":"ok"}`. Not checked yet: `/` with the CSP header, the editor in the browser of the PC, and the rasterizer command | Do the steps in [Artifact on the Pi](#artifact-on-the-pi) | `node --version` gives a Node 22 version from `v22.18.0` (the range of `engines.node`, **[PROPOSED]** ([ADR-0020](../adr/0020-e-ink-hat-e-is-the-mvp-display.md)); for example `v22.23.5` of `.nvmrc`; the Pi of tano runs `v22.23.5`, [pinout](pinout.md#board-as-tested)); `sha256sum -c` gives `OK`; the server writes no error; `curl` of `/api/health` gives `200` and `{"status":"ok"}`; `curl` of `/` gives `200` with the header `content-security-policy: default-src 'self'; ...`; the rasterizer command gives `"arch":"arm"` and `"first":[255,0,0,255]`; the browser of the PC shows the editor | 1.39 |
| 3 | `update.sh` installs a release with the systemd unit, rolls back a release that fails, and the service starts after a Pi restart as the user `magicdashboard` in the groups `spi` and `gpio`. **Status: partly done (2026-12-06, tano).** The container part of card 1.41 passes (`pnpm install:check`). On the Pi, the first installation of `magicdashboard-0.0.0-6e2117b09531-armv7` ended with `is installed and healthy` and exit code 0; `current` points to that release; the unit is `enabled` and `active`; `/api/health` gave `{"status":"ok"}`; the server runs as `magicdashboard` (uid 999) from `/usr/local/bin/node`, in the groups `spi` and `gpio`. Not done yet: the restart of the Pi and the update with a broken migration. Do item 2 first | Do the steps in [Installation on the Pi](#installation-on-the-pi) | The first `update.sh` ends with `is installed and healthy` and exit code 0; `systemctl is-enabled magicdashboard` gives `enabled`; after `sudo reboot`, `curl` of `/api/health` gives `200` without a manual step; `ps` shows the server as `magicdashboard`, and `id magicdashboard` shows the groups `spi` and `gpio`; the update with a broken migration ends with exit code 2, `readlink /opt/magicdashboard/current` gives the first release, `diff -r` of the data folder and the copy gives no difference other than `frame.png`, `snapshots.json` and `last-refresh.json`, and `/api/health` gives `200` | 1.41 |
| 4 | The HAT (E) adapter (the Python helper with the official driver, started from Node) operates the panel, and the refresh time through the helper is recorded. **Status: done (2026-12-06, tano)** on the artifact `magicdashboard-0.0.0-6e2117b09531-armv7`, run as `magicdashboard`: the modules load; the sha256 of `epd7in3e.py` (`8fcb4d2c…`) and `epdconfig.py` (`e53e361f…`) in the artifact are equal to the copies in `~/e-Paper` on the Pi; the panel shows the six bars; driver default: `The refresh took 35.5 s`, exit 0; `--fast`: `20.4 s`, exit 0; a run at once after it was refused (`Try again in 175 s`, exit 1, nothing sent). The Pi still reports under-voltage (card 0.2), so the times can change with a correct power supply. Cards 0.8 and 3.2 ([ADR-0021](../adr/0021-hat-e-through-the-official-python-driver.md)). Do item 2 first (the artifact on the Pi) | Do the steps in [HAT (E) panel check](#hat-e-panel-check) | The modules load; the sha256 of `epdconfig.py` on the Pi is `e53e361f5061b3a62ca143001e20afc530593035556addd57ecd4dbf815ec9f3` (else write the Pi value here and compare the two files); `panel-check` ends with `OK. The refresh took <n> s` and exit code 0; the panel shows six bars (black, white, yellow, red, blue, green from left to right); `<n>` is about 30–35 s with the driver default and about 15–19 s with `--fast` (the clock of tano measured about 30.3 s and 15.3 s for the refresh only, [ADR-0009](../adr/0009-e6-format-hat-e.md#measured-on-the-panel)); a second run within 180 s is refused and sends nothing | 0.8, 3.2 |
| 5 | The server with the profile `hat-e` shows the active dashboard on the panel (card 3.4, scenario 2 on the HAT (E), [ADR-0020](../adr/0020-e-ink-hat-e-is-the-mvp-display.md)). **Status: partly done (2026-12-06, tano).** `update.sh` updated the Pi from `magicdashboard-0.0.0-6e2117b09531-armv7` to `magicdashboard-0.0.0-749c09db6b77-armv7` (exit 0); the start-up checks passed (`devices ok`, helper `check` exit 0); with `"profile": "hat-e"` the service started (`{"status":"ok"}`), the coordinator started with the `welcome` dashboard, and its first refresh took 34.9 s (`present started` 00:24:19Z, `present done` 00:24:54Z, then `display asleep`); after tano activated a new dashboard (two price widgets with mock data and a device status widget), the panel showed it (photo seen by the agent, not in the repo). Not recorded yet: the comparison with the `hat-e` preview of the editor, and the 180 s check with `/api/commands`. Do items 3 and 4 first, and install a release with card 3.4 with `update.sh` (item 3) while the profile is still `file` | Do the steps in [Server with the profile hat-e](#server-with-the-profile-hat-e) | The service starts (`/api/health` gives `200`) and the journal has `display: the HAT (E) panel through the Python helper` and no `The server did not start`; the first refresh comes at most 180 s after the last refresh of the panel (plus the 10 s window and about 35 s for the refresh); the panel shows the active dashboard and it is equal to the `hat-e` preview of that dashboard in the editor (and to `frame.png`); each `present done` is followed by `display asleep`; two refreshes are always 180 s or more apart; with `profile: "file"` again, the panel does not change and the server writes `frame.png` again | 3.4 |
| 6 | systemd keeps the server running and stops it in order (card 2.2): a killed server restarts, a server without watchdog pings restarts, a stop during a refresh leaves the panel asleep with a complete image, the memory limit applies and the journal has a size limit. The container part passes with `pnpm install:check` (steps 6 to 9). Do items 3 and 5 first, and install a release with card 2.2 with `update.sh` (item 3) | Do the steps in [systemd on the Pi](#systemd-on-the-pi) | `cgroup.controllers` lists `memory` and `memory.max` of the service is `536870912`; `WatchdogTimestamp` moves and `NRestarts` does not change in 1 min; after `kill -KILL`, no new `MainPID` for 180 s, then a new `MainPID` and `/api/health` `200`; after `kill -STOP`, the journal has `Watchdog timeout`, and a new `MainPID` comes about 255 s after the stop (60 s + 15 s + 180 s), and `/api/health` gives `200` again; a `systemctl stop` in the middle of a refresh takes until the refresh ends, the journal has `present done` and `display asleep` before `server stopped`, the panel shows the complete image, and `ExecMainStatus` is `0`; `journalctl --disk-usage` is at most 64 MB (or 16 MB without a persistent journal) | 2.2 |
| 7 | The network monitor sees a loss of the route to the router and its return, the scheduler makes no provider request while offline, and requests the expired data with jitter when the network comes back (card 2.4, [ADR-0018](../adr/0018-phase-1-implementation-defaults.md) row "Network monitor"). **Status: not done.** | The steps in [Network monitor](#network-monitor) | The journal shows `network monitor started` with `"online":true`; about 10 to 15 s after the route is removed, `network changed` with `"online":false`; no `provider request started` of a provider other than `system` between the two `network changed` lines; about 10 to 15 s after the route comes back, `network changed` with `"online":true`, then (if the active dashboard has expired data of a network provider) `provider request started` 0 to 30 s later; SSH stays open | 2.4 |
| 8 | The server waits for the time sync of systemd-timesyncd: no provider request before it, requests after it (card 2.3) | The steps in [Time sync on the Pi](#time-sync-on-the-pi) | Before the sync: the log has `the wall-clock time is not synced` and no `time synced`. After the marker is there: one `time synced` line, at most 5 s after the marker time, then requests of the providers. With a clock that was synced before the start: no `not synced` line | 2.3 |
| 9 | Without internet the panel keeps the last frame with a stale status, and a restart of the server without internet shows the last dashboard from the cached snapshots and images (card 2.17, RFP scenario 3). The tests on the PC (`apps/server/src/offline.test.ts`) cover the same steps with a fake network. **Status: not done.** Do item 7 first | The steps in [Offline start-up](#offline-start-up) | Before the cut, the panel shows the price with no stale badge. At most about 18 min after the default route is removed (15 min after the last request of the price, plus the 180 s policy; it can be earlier if the last request came some minutes before the cut), the panel shows the same price with the badge `Stale · <time of the data>` (or `Desactualizado · …` with an `es` locale) in the `muted` color, and the journal has no `provider request started` of a provider other than `system`. After the restart of the service without the route: `network monitor started` with `"online":false`, one `render done` and one `present done`, and the panel shows the same dashboard, price, badge and icons as before the restart. When the route comes back: `network changed` with `"online":true`, `provider request started` 10 to 45 s later, and the badge goes away at the next refresh (at most 180 s after the last refresh) | 2.17 |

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

Preconditions on the Pi: a Node 22 from 22.18.0 **[PROPOSED]** ([ADR-0020](../adr/0020-e-ink-hat-e-is-the-mvp-display.md)) in `/usr/local/bin/node` (`/usr/local/bin/node --version` gives `v22.x`, 22.18.0 or later; on the Pi of tano it is a link to `/opt/node/bin/node`, and `/opt/node` is a link to the folder of the official 22.23.5, `/opt/node-v22.23.5-linux-armv7l`, 2026-12-06, [pinout](pinout.md#board-as-tested)). The unit and `update.sh` assume this path [PROPOSED]: no card fixes it yet. If `command -v node` gives a different path, install an official Node 22 `linux-armv7l` tarball again, for example `sudo tar -xzf node-v22.23.5-linux-armv7l.tar.gz -C /usr/local --strip-components=1`, or write the path in this item and change `NODE` of `update.sh` and `ExecStart` of the unit before the check; the groups `spi` and `gpio` exist (`getent group spi gpio`); the manual server of item 2 is stopped.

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

The steps of item 4 (cards 0.8 and 3.2). They run the adapter of card 3.2 once, outside the server, with a test frame ([ADR-0018](../adr/0018-phase-1-implementation-defaults.md), row "HAT (E) panel check"). Since card 3.4, the server can also use the HAT (E) (`profile: "hat-e"`, item 5): stop the service before this check. Replace `<name>` with the release folder of item 2 (`magicdashboard-<version>-armv7`).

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

`panel-check` reads the server config (`/etc/magicdashboard/config.json` with `NODE_ENV=production`) for the data folder and the Python interpreter (`python` of the config, if there is no `--python`), takes the SPI lock of the server in `/run/magicdashboard` (it stops with a message if the server runs), and writes `last-refresh.json` in the data folder before its refresh (the start) and after it (the end), so the server also waits 180 s. On a new data folder it also writes `meta.json` (the server store). Ctrl+C during the refresh does not stop it at once: it waits until the panel sleeps and PWR is cut, then it exits. The user of step 3 must be in the groups `spi` and `gpio` (`magicdashboard` is, card 1.41). It does not know about the clock script: step 1 and step 2 are necessary. The helper runs in `/tmp` (the GPIO library can write small files to its working folder). If the helper fails, `panel-check` prints the reason (for example `BUSY did not go low after the refresh command`) and exit code 1; the panel is put to sleep and PWR is cut also then. Write the two times, the exit codes, the `epdconfig.py` hashes and the date in item 4. After the check, start the clock script again if you want it.

## Server with the profile hat-e

The steps of item 5 (card 3.4). The server presents the active dashboard on the panel through the adapter of card 3.2 ([ADR-0018](../adr/0018-phase-1-implementation-defaults.md), rows "Configuration fields", "Server profile hat-e", "HAT (E) start-up check" and "Panel preview file"). Only the server uses the panel: the panel check of item 4 and the clock script must not run (the server holds the SPI lock, so `panel-check` stops with a message; the clock script cannot see the lock).

Preconditions on the Pi: items 3 and 4 are done; a release with card 3.4 is installed with `update.sh` (item 3) and the config still has `"profile": "file"`; a correct power supply (card 0.2), else write "under-voltage" in item 5.

```bash
# 1. Nothing else may use the panel.
pkill -f epaper_clock.py; pgrep -af epaper_clock.py || echo "clock stopped"
# The server cannot see the refreshes of the clock script: wait 180 s after its last refresh.
sleep 180
# 2. The start-up check of the server, by hand (the server does the same checks at start-up).
sudo -u magicdashboard test -r /dev/spidev0.0 -a -w /dev/spidev0.0 -a -r /dev/gpiochip0 -a -w /dev/gpiochip0 && echo "devices ok"
sudo -u magicdashboard /usr/bin/python3 -I -B /opt/magicdashboard/current/app/node_modules/@magicdashboard/display/python/hat_e_helper.py check; echo "exit $?"   # exit 0, no output
# 3. Keep a copy of the config, then set the profile hat-e (the other fields do not change).
sudo cp -p /etc/magicdashboard/config.json /etc/magicdashboard/config.json.file-profile
sudo /usr/local/bin/node -e "const fs = require('node:fs'); const f = '/etc/magicdashboard/config.json'; const c = JSON.parse(fs.readFileSync(f, 'utf8')); c.profile = 'hat-e'; fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n');"
sudo cat /etc/magicdashboard/config.json                     # "profile": "hat-e"
# Optional: "python" (default /usr/bin/python3) and "hatEFast" (default false: the driver default refresh).
# 4. Restart the service and read its log (Ctrl+C stops only journalctl). With the unit of card 2.2,
#    a stop during a refresh waits until the refresh ends and the panel sleeps (up to about 40 s).
#    With an older unit (before card 2.2) a stop cuts the refresh (the panel sleeps, but shows an
#    incomplete image): then wait for `display asleep` after the last `present started` first.
sudo systemctl restart magicdashboard
sleep 15 && curl -i http://127.0.0.1:8080/api/health          # 200
journalctl -u magicdashboard -b --no-pager | grep -e 'server starting' -e 'HAT (E)' -e 'did not start' -e 'coordinator started'
journalctl -u magicdashboard -f | grep --line-buffered -e 'render started' -e 'present started' -e 'present done' -e 'present failed' -e 'display asleep' -e 'sleep failed' -e 'refresh'
```

Wait for the first refresh: the server waits 180 s after the last refresh of the panel (also a refresh of the profile `file`, or of `panel-check`: `last-refresh.json`), then 10 s (the window of the coordinator), and the refresh takes about 35 s. The journal shows `render started`, `present started`, `present done` and `display asleep` with the same `renderId`; the time between `present started` and `present done` is the refresh time.

On the PC, open `http://<pi>.local:8080/`, open the active dashboard and select the preview profile `hat-e`. Compare the preview with the panel: the same widgets, text and colors (the preview paints each panel color with its RGB value; the panel colors are less bright). The server also writes the frame on the panel to `/var/lib/magicdashboard/frame.png`:

```bash
sudo cp /var/lib/magicdashboard/frame.png /tmp/panel.png && sudo chmod a+r /tmp/panel.png
# on the PC: scp <pi>.local:/tmp/panel.png . and open it
```

The 180 s rule: request a refresh at once after a refresh, and read the times in the journal. The next `present started` is 180 s or more after the end of the last refresh (`present done`), never before:

```bash
curl -s -X POST -H 'content-type: application/json' -d '{"type":"display.refresh"}' http://127.0.0.1:8080/api/commands; echo
journalctl -u magicdashboard --since '-10 min' --no-pager | grep -e 'present started' -e 'present done' -e 'display asleep'
```

If the service does not start, `journalctl -u magicdashboard -b` has `The server did not start: HAT (E) adapter: …` with the name of the missing device, program or Python module (`missing /dev/spidev0.0`: enable SPI with `sudo raspi-config nonint do_spi 0` and reboot; `not accessible for this user`: `id magicdashboard` must show `spi` and `gpio`; `a Python module of the driver is missing`: install the Debian packages that the message names).

To go back to the profile `file` (the panel keeps its last image; it is not cleared). With an older unit (before card 2.2), first wait for `display asleep` after the last `present started` in the journal:

```bash
sudo cp -p /etc/magicdashboard/config.json.file-profile /etc/magicdashboard/config.json
sudo systemctl restart magicdashboard
sleep 15 && curl -i http://127.0.0.1:8080/api/health          # 200
journalctl -u magicdashboard -b --no-pager | grep -e 'coordinator started'   # "profile":"file"
```

Write the result, the refresh time and the date in item 5.

## Windowed refresh (ADR-0031)

[ADR-0031](../adr/0031-redraw-rules-and-windowed-refresh.md) [PROPOSED]: windowed refreshes (command `0x83`) and a refresh every 2 min. **Not tested on the panel.** tano accepted that it breaks the 180 s minimum. Do this only after the section "Server with the profile hat-e" passes.

Prepare a dashboard on the PC: a clock with the step "2 min" at the top left, a price next to it, and a weather widget below. Activate it.

```bash
# 1. Keep a copy of the config, then set hatEPartial (the other fields do not change).
sudo cp -p /etc/magicdashboard/config.json /etc/magicdashboard/config.json.no-partial
sudo /usr/local/bin/node -e "const fs = require('node:fs'); const f = '/etc/magicdashboard/config.json'; const c = JSON.parse(fs.readFileSync(f, 'utf8')); c.hatEPartial = true; fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n');"
sudo systemctl restart magicdashboard
# 2. The log: "partial" with the window, or "full". The first refresh after the start is full.
journalctl -u magicdashboard -f | grep --line-buffered -e 'present started' -e 'present done' -e 'present failed' -e 'render done'
```

Check and write in item 5:

1. Only the window flashes. The rest of the screen does not change.
2. The edges of the window are correct: no line of pixels missing at the bottom, no shift of 2 pixels to the side.
3. The time between `present started` and `present done`, for a window (`"mode":"partial"`) and for a full refresh. Write if the window had `"fast":true`.
4. A photo of a white area and a colored area outside the window after 1, 5, 10 and 30 windows, and after the next full refresh (each hour, or after 30 windows). Look for colors that fade or a blue tint.
5. A price that moves less than 1 % does not cause a refresh. The news tile changes at most each 30 min.

To stop the windowed refresh:

```bash
sudo cp -p /etc/magicdashboard/config.json.no-partial /etc/magicdashboard/config.json
sudo systemctl restart magicdashboard
```

## systemd on the Pi

The steps of item 6 (card 2.2). They are the steps 6 to 9 of `pnpm install:check` on the real Pi, with the shipped unit ([ADR-0018](../adr/0018-phase-1-implementation-defaults.md), rows "systemd restart and limits", "systemd watchdog" and "journald limit"). Preconditions: a release with card 2.2 is installed with `update.sh` (item 3), and the service runs.

```bash
# 1. The memory controller: MemoryMax does nothing if the kernel has no memory cgroup.
cat /sys/fs/cgroup/cgroup.controllers                       # must list "memory"
cat /sys/fs/cgroup/system.slice/magicdashboard.service/memory.max   # 536870912
systemctl show -p Restart,WatchdogUSec,NotifyAccess,KillMode,TimeoutStopUSec,MemoryMax magicdashboard
# 2. The journald limit.
cat /etc/systemd/journald.conf.d/magicdashboard.conf
systemd-analyze cat-config systemd/journald.conf | grep -e MaxUse -e MaxFileSize -e MaxRetention
journalctl --disk-usage                                     # at most 64M (16M without /var/log/journal)
# 3. The watchdog pings: the timestamp moves, and there is no restart.
systemctl show -p WatchdogTimestamp,NRestarts magicdashboard; sleep 65; systemctl show -p WatchdogTimestamp,NRestarts magicdashboard
journalctl -u magicdashboard -b --no-pager | grep 'systemd watchdog'   # no line ("the ping failed" is an error)
# 4. A killed server restarts.
pid=$(systemctl show -p MainPID --value magicdashboard); sudo kill -KILL "$pid"
sleep 60; systemctl show -p MainPID magicdashboard            # no MainPID (0): the restart waits 180 s
sleep 160; systemctl show -p MainPID,NRestarts magicdashboard; curl -i http://127.0.0.1:8080/api/health   # new MainPID, 200
# 5. A server without pings restarts (SIGSTOP stops its event loop): after 60 s, SIGABRT, then SIGKILL after 15 s, then the restart after 180 s.
pid=$(systemctl show -p MainPID --value magicdashboard); sudo kill -STOP "$pid"
sleep 300; journalctl -u magicdashboard --since '-6 min' --no-pager | grep -i -e watchdog -e 'Main process exited'
systemctl show -p MainPID,NRestarts magicdashboard; curl -i http://127.0.0.1:8080/api/health   # new MainPID, 200
```

The stop during a refresh, with the profile `hat-e` (item 5). Request a refresh (the server waits 180 s after the last refresh), and stop the service a few seconds after `present started`:

```bash
curl -s -X POST -H 'content-type: application/json' -d '{"type":"display.refresh"}' http://127.0.0.1:8080/api/commands; echo
journalctl -u magicdashboard -f | grep --line-buffered -m 1 'present started'; sleep 5
time sudo systemctl stop magicdashboard                     # takes until the refresh ends (about 30 s)
journalctl -u magicdashboard --since '-3 min' --no-pager | grep -e 'server stopping' -e 'present done' -e 'present failed' -e 'display asleep' -e 'server stopped'
systemctl show -p ExecMainStatus,Result magicdashboard      # 0, success
sudo systemctl start magicdashboard
```

The panel shows the complete image (not a part of it), the journal shows `present done` (not `present failed`) and `display asleep` before `server stopped`. Write the results, the times and the date in item 6.

## Network monitor

The steps of item 7 (card 2.4). The test removes only the **default route** for some minutes; the route of the LAN stays, so an SSH session from the LAN stays open. `systemd-run` runs the removal and the restore as one transient unit: the route comes back also if the SSH session closes. Do not use `ip link set wlan0 down` or `nmcli radio wifi off`: these cut the SSH session and the Wi-Fi does not come back without a restart.

Preconditions on the Pi: a release with card 2.4 is installed with `update.sh` (item 3); the service runs; SSH from a computer on the same LAN (not through the internet).

```bash
# 1. The first sample at start-up.
sudo systemctl restart magicdashboard
sleep 15 && journalctl -u magicdashboard --no-pager --since "$(systemctl show -p ActiveEnterTimestamp --value magicdashboard)" | grep -e 'network monitor started'   # "online":true, one line
# 2. The default route now (write it down). Expected: one line "default via <router> dev wlan0 ...".
ip -4 route show default
# The link state that the monitor reads (it accepts "up" or "unknown"). If step 1 shows "online":false
# while the Pi has internet, this value is the likely cause: write it in item 7.
cat /sys/class/net/wlan0/operstate                             # the interface of the default route
# 3. Remove the default route for 20 minutes (longer than the 15 min maxAge of the price widget),
#    then add the same route again. One transient unit: it runs also if this SSH session closes,
#    and a stop of the unit (or the end of the 20 minutes) adds the route again (the trap).
ROUTE="$(ip -4 route show default | head -n 1)"; echo "$ROUTE"
sudo systemd-run --unit=magicdashboard-offline-test --collect sh -c "trap 'ip route replace $ROUTE' EXIT; trap 'exit 0' TERM; ip route del $ROUTE && { sleep 1200 & wait \$!; }"
# 4. Watch the journal (Ctrl+C stops only journalctl). Expected order: "network changed" false
#    (10 to 15 s after step 3), no "provider request started" except the provider "system",
#    "network changed" true (10 to 15 s after the route comes back), then the expired keys.
journalctl -u magicdashboard -f | grep --line-buffered -e 'network changed' -e 'provider request started' -e 'network monitor'
```

During the 20 minutes, check in a second SSH session that the default route stays removed. A DHCP renewal or a reconnect of the Wi-Fi can add it again before the data expires; then the test does not show the request of the expired data, so do it again:

```bash
ip -4 route show default || true                               # no output while the test runs
```

After the 20 minutes, check that the route is back and that the unit ended:

```bash
ip -4 route show default                                       # the same line as in step 2
systemctl status magicdashboard-offline-test --no-pager || echo "unit ended"
journalctl -u magicdashboard --since '-30 min' --no-pager | grep -e 'network changed' -e 'provider request started'
```

To stop the test early: `sudo systemctl stop magicdashboard-offline-test` (the trap adds the route again; check with `ip -4 route show default`). If the route does not come back, a restart of the network or of the Pi restores it: `sudo systemctl restart NetworkManager` (Raspberry Pi OS with NetworkManager) or `sudo reboot`.

Write the result and the date in item 7.

## Time sync on the Pi

The steps of item 8 (card 2.3, [ADR-0018](../adr/0018-phase-1-implementation-defaults.md), rows "Time sync source" and "Time sync wiring"). The server reads the marker file of systemd-timesyncd. Run the commands in an SSH session on the Pi, with a release of card 2.3 or later installed.

1. Make sure that the Pi uses systemd-timesyncd and that the user `magicdashboard` can see the marker:

```bash
systemctl is-active systemd-timesyncd                  # active
timedatectl show -p NTPSynchronized --value            # yes
ls -l --time-style=full-iso /run/systemd/timesync/synchronized
sudo -u magicdashboard test -e /run/systemd/timesync/synchronized && echo marker-visible
```

2. Normal start (the clock was synced before the start): restart the server and read the journal. There is no line `the wall-clock time is not synced`:

```bash
sudo systemctl restart magicdashboard
sleep 20 && journalctl -u magicdashboard --since '-1 min' --no-pager | grep -e 'not synced' -e 'time synced' -e 'server started'
```

3. Start before the sync: stop the time sync, remove the marker, start the server, wait 60 s, then start the time sync again. The marker comes back after the next sync (this needs the network):

```bash
sudo systemctl stop systemd-timesyncd
sudo rm -f /run/systemd/timesync/synchronized
sudo systemctl restart magicdashboard
sleep 60 && journalctl -u magicdashboard --since '-2 min' --no-pager | grep -e 'not synced' -e 'time synced' -e 'jobId' | head -20
sudo systemctl start systemd-timesyncd
sleep 30 && ls -l --time-style=full-iso /run/systemd/timesync/synchronized
journalctl -u magicdashboard --since '-2 min' --no-pager | grep -e 'time synced' -e 'jobId' | head -20
```

Expected: before `systemctl start systemd-timesyncd`, the line `the wall-clock time is not synced` and no request line of a provider that needs the network (the system provider of the status and welcome dashboards still runs). After it, one line `time synced` (its time is at most 5 s after the time of the marker), then the requests start. Write the result and the date in item 8.

## Offline start-up

The steps of item 9 (card 2.17). They use the same transient unit as item 7: only the **default route** goes away, so SSH from the LAN stays open. They restart the **service**, not the Pi: the system clock stays synced. After a reboot of the Pi without a network, the clock is not synced (the Pi has no hardware clock): then the panel shows the last value and the icons with the "time not synced" indicator in place of the stale badge. The tests on the PC cover that case; do not check it on the Pi with this procedure.

Preconditions on the Pi: a release with cards 2.4 and 2.17 is installed with `update.sh` (item 3); the service runs; the active dashboard has a price widget (a mock provider is sufficient: offline, only the provider `system` runs); the last refresh of the panel shows the price with no stale badge.

```bash
# 1. Remove the default route for 25 minutes (as in item 7, with a longer wait).
ROUTE="$(ip -4 route show default | head -n 1)"; echo "$ROUTE"
sudo systemd-run --unit=magicdashboard-offline-start --collect sh -c "trap 'ip route replace $ROUTE' EXIT; trap 'exit 0' TERM; ip route del $ROUTE && { sleep 1500 & wait \$!; }"
date -u                                                        # write down the time of the cut
# 2. Watch the journal in a second SSH session (Ctrl+C stops only journalctl).
journalctl -u magicdashboard -f | grep --line-buffered -e 'network changed' -e 'provider request started' -e 'snapshot' -e 'render done' -e 'present done'
# 3. At most about 18 minutes after the cut: look at the panel. Expected: the same price with "Stale · <time>".
# 4. Still without the route (less than 25 minutes after the cut), restart the service. A restart of the
#    service keeps the boot id, so the 180 s policy still applies: the first present can wait up to 180 s.
ip -4 route show default || echo "no default route"            # expected: "no default route"
sudo systemctl restart magicdashboard
sleep 240 && journalctl -u magicdashboard --no-pager --since '-5 min' | grep -e 'network monitor started' -e 'render done' -e 'present done' -e 'provider request started'
# Expected: "network monitor started" with "online":false, one "render done", one "present done",
# no "provider request started" except the provider "system". The panel shows the same frame as in step 3.
# 5. Wait for the end of the 25 minutes (or stop the unit), then check the return.
sudo systemctl stop magicdashboard-offline-start
ip -4 route show default                                       # the same line as in step 1
sleep 240 && journalctl -u magicdashboard --no-pager --since '-5 min' | grep -e 'network changed' -e 'provider request started' -e 'present done'
# Expected: "network changed" with "online":true, then "provider request started", then "present done";
# the panel shows the price without the stale badge.
```

If the route does not come back, do the recovery of item 7 (`sudo systemctl restart NetworkManager` or `sudo reboot`).

Write the result and the date in item 9.
