# Hardware checklist

Manual checks on the Raspberry Pi that tests on the PC cannot do. Card 3.3 of the [plan](../plan.md) makes this the checklist for each release. Each card that adds an item gives the card number.

| # | Check | How to do it | Expected result | Card |
|---|---|---|---|---|
| 1 | The server uses the kernel boot id, and the boot id does not change when the process restarts | Run `cat /proc/sys/kernel/random/boot_id`. Write down the `bootId` that the server uses: from card 1.24, the `bootId` field of the start-up log line; before card 1.24, run `node --input-type=module -e "import('./dist/index.js').then((m) => { const c = m.createSystemClock({ timeSync: { isSynced: () => true } }); console.log(c.bootId(), c.monotonicNow()); })"` in `apps/server` (after `pnpm turbo build`), and run `cat /proc/uptime` immediately after. Restart the server process (not the Pi) and write down the server `bootId` again. Then reboot the Pi and do all the steps again | Before the reboot, the two server values are the same and equal to `/proc/sys/kernel/random/boot_id`. After the reboot, the server value is different and equal to the new `/proc/sys/kernel/random/boot_id`. `monotonicNow()` / 1000 is less than 1 s from the first number of `/proc/uptime`. Thus the cooldown continues after a restart of the process ([ADR-0005](../adr/0005-refresh-coordinator.md), start-up rule) | 1.5 |
| 2 | The armv7 artifact starts on the Pi, `GET /api/health` responds and `/` serves the editor. **Status: open.** The container part of card 1.39 passes (`pnpm artifact:armv7:check`); this Pi part is not done yet (development only on the PC, owner decision) | Do the steps in [Artifact on the Pi](#artifact-on-the-pi) | `node --version` gives `v22.22.3`; `sha256sum -c` gives `OK`; the server writes no error; `curl` of `/api/health` gives `200` and `{"status":"ok"}`; `curl` of `/` gives `200` with the header `content-security-policy: default-src 'self'; ...`; the rasterizer command gives `"arch":"arm"` and `"first":[255,0,0,255]`; the browser of the PC shows the editor | 1.39 |

## Artifact on the Pi

The steps of item 2 (card 1.39). They are the same steps that `pnpm artifact:armv7:check` does in the armv7 container ([ADR-0018](../adr/0018-phase-1-implementation-defaults.md), row "armv7 artifact check"). The installation with `update.sh`, rollback and a systemd unit is card 1.41: these steps are manual and temporary. Replace `<version>` with the version in the file name, and `<pi>` with the host name of the Pi.

On the PC, in the repo root (Docker must run):

```bash
pnpm artifact:armv7
pnpm artifact:armv7:check
scp artifacts/magicdashboard-<version>-armv7.tar.gz artifacts/magicdashboard-<version>-armv7.tar.gz.sha256 <pi>.local:/tmp/
```

On the Pi (the official Node 22.22.3 `linux-armv7l` binary is installed, card 0.1; the artifact does not contain Node):

```bash
node --version                                    # v22.22.3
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
