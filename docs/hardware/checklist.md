# Hardware checklist

Manual checks on the Raspberry Pi that tests on the PC cannot do. Card 3.3 of the [plan](../plan.md) makes this the checklist for each release. Each card that adds an item gives the card number.

| # | Check | How to do it | Expected result | Card |
|---|---|---|---|---|
| 1 | The server uses the kernel boot id, and the boot id does not change when the process restarts | Run `cat /proc/sys/kernel/random/boot_id`. Write down the `bootId` that the server uses: from card 1.24, the `bootId` field of the start-up log line; before card 1.24, run `node --input-type=module -e "import('./dist/index.js').then((m) => { const c = m.createSystemClock({ timeSync: { isSynced: () => true } }); console.log(c.bootId(), c.monotonicNow()); })"` in `apps/server` (after `pnpm turbo build`), and run `cat /proc/uptime` immediately after. Restart the server process (not the Pi) and write down the server `bootId` again. Then reboot the Pi and do all the steps again | Before the reboot, the two server values are the same and equal to `/proc/sys/kernel/random/boot_id`. After the reboot, the server value is different and equal to the new `/proc/sys/kernel/random/boot_id`. `monotonicNow()` / 1000 is less than 1 s from the first number of `/proc/uptime`. Thus the cooldown continues after a restart of the process ([ADR-0005](../adr/0005-refresh-coordinator.md), start-up rule) | 1.5 |
| 2 | The armv7 artifact starts on the Pi, `GET /api/health` responds and `/` serves the editor. **Status: open.** The container part of card 1.39 passes (`pnpm artifact:armv7:check`); this Pi part is not done yet (development only on the PC, owner decision) | Do the steps in [Artifact on the Pi](#artifact-on-the-pi) | `node --version` gives `v22.22.3`; `sha256sum -c` gives `OK`; the server writes no error; `curl` of `/api/health` gives `200` and `{"status":"ok"}`; `curl` of `/` gives `200` with the header `content-security-policy: default-src 'self'; ...`; the rasterizer command gives `"arch":"arm"` and `"first":[255,0,0,255]`; the browser of the PC shows the editor | 1.39 |
| 3 | The rasterizer benchmark runs on the Pi 2 and its JSON result comes back to the PC. **Status: open.** Only on the branch `card/1.40` (not merged into `master`). Do it after item 2 | Do the steps in [Benchmark on the Pi](#benchmark-on-the-pi) | `ldd --version` gives glibc 2.36 or higher; the benchmark prints a table with three rows and writes `~/magicdashboard-bench/bench-pi2.json`; no row has `FAILED`, `NOT VALID` or `n/a` in "cold frame" (except a rasterizer that cannot run, see below); `NOT VALID (error tiles)` means that the rasterizer drew error tiles or a render failed: its numbers are not valid, the JSON file gives the reasons in `invalid`, and the exit code is 1; `smoke` is `false` in the JSON file; `host.board` names the board (for example `Raspberry Pi 2 Model B Rev 1.1`) and `host.revision` gives its revision code. If a rasterizer cannot run (for example `sharp` with `SIGILL`), its row shows `FAILED (<signal>)`, the other rasterizers still run, the JSON file has its `message`, and the exit code is 1: write down the error and the board: the libvips of `sharp` 0.35.6 is marked ARMv8, and the Pi 2 v1.1 is ARMv7 ([ADR-0018](../adr/0018-phase-1-implementation-defaults.md), row "Benchmark ARM binaries"). The benchmark does not select the rasterizer: tano does, with the thresholds of [ADR-0003](../adr/0003-render-engine-and-process.md) | 1.40 |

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

## Benchmark on the Pi

The steps of item 3 (card 1.40). They are the same commands that `pnpm artifact:armv7:bench` runs in the armv7 container, without `--smoke` ([ADR-0018](../adr/0018-phase-1-implementation-defaults.md), rows "Rasterizer benchmark" and "armv7 artifact bench"). The benchmark takes some minutes for each rasterizer. Use the Pi only for the benchmark during the run: other work changes the numbers.

On the PC, in the repo root, on the branch `card/1.40` with no change (Docker must run). Make the folder `~/magicdashboard-bench` on the Pi first (`ssh <pi>.local mkdir -p magicdashboard-bench`). The files go to the SD card, not to `/tmp`: on Debian trixie `/tmp` can be a `tmpfs`, which uses the RAM that the benchmark measures:

```bash
git switch card/1.40
pnpm artifact:armv7
pnpm artifact:armv7:check
scp artifacts/magicdashboard-<version>-armv7.tar.gz artifacts/magicdashboard-<version>-armv7.tar.gz.sha256 <pi>.local:magicdashboard-bench/
```

On the Pi (Node 22.22.3 as in item 2). Stop the server of item 2 first (Ctrl+C), so that only the benchmark uses the CPU and the RAM:

```bash
node --version                                    # v22.22.3
ldd --version | head -n 1                         # glibc 2.36 or higher (sharp needs it)
grep -E '^(Model|Hardware|Revision)' /proc/cpuinfo
free -m                                           # write down the swap (total and used) before the run
findmnt -no FSTYPE /tmp                           # write it down: tmpfs uses RAM
cd ~/magicdashboard-bench && sha256sum -c magicdashboard-<version>-armv7.tar.gz.sha256
tar -xzf magicdashboard-<version>-armv7.tar.gz
cd magicdashboard-<version>-armv7/app
node dist/bench/main.js --out ~/magicdashboard-bench/bench-pi2.json   # as your user, not root; no --smoke on the Pi
free -m                                           # write down the swap after the run
```

The benchmark reads `examples/benchmark.json` of the artifact, starts each server on a free port of `127.0.0.1` with a temporary data folder in the folder of `os.tmpdir()` (some kB), and deletes the folder at the end. It needs no network.

On the PC, get the result back and keep it with the card:

```bash
scp <pi>.local:magicdashboard-bench/bench-pi2.json docs/hardware/bench-pi2-<date>.json
```

Send the JSON file and the table that the benchmark printed to tano. Write the result and the date in item 3. Then remove `~/magicdashboard-bench` on the Pi.
