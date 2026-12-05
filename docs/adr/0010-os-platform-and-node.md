# ADR-0010 — Raspberry Pi OS and Node version

- **Status:** Partly accepted (tano, 2026-12-04): **Raspberry Pi OS Trixie armhf** and **Node 22 LTS on the Pi 2**, with a plan before its EOL. Recorded in Phase 0: the board is a Pi 2 Model B Rev 1.1 (revision a21041, ARMv7, BCM2836), see [pinout.md](../hardware/pinout.md#hardware-to-record-in-phase-0). Pending: the exit before the EOL of Node 22
- **Date:** 2026-12-04
- **Related:** RFP §12.1, §18.1, §18.6; INV-016; [review](../review-2026-12-04.md) F1, F3

## Context

Verified in `nodejs.org/dist/index.json` (2026-12-04):

| Line | Status | Official `linux-armv7l` |
|---|---|---|
| Node 22 "Jod" | Maintenance LTS, **EOL 2027-04-30** (confirmed) | Yes |
| Node 24 "Krypton" | Maintenance LTS since 2026-10-20 | No (armv7 became "experimental" in v24, nodejs/node#58071) |
| Node 26 "Lithium" | Active LTS since 2026-10-28 | No |

`unofficial-builds.nodejs.org` does not publish armv7l. Debian trixie has `nodejs` 20.x for armhf, with Debian security patches.

Raspberry Pi OS **Trixie** (Debian 13) is the current version. Bookworm is now "Legacy". Trixie has glibc 2.41 and libgpiod 2.2.1.

The Pi 2 Model B v1.1 is ARMv7 (BCM2836). The v1.2 is ARMv8 (BCM2837), but the 64-bit Raspberry Pi OS does not officially list it.

The original Pi Zero (ARMv6) has no Node ≥ 24 builds and no resvg binary: it **is not viable** with this stack.

## Decision

- **Raspberry Pi OS Trixie, 32 bits (armhf)** (tano, 2026-12-04). Consequences: glibc 2.41 (the CI container that compiles the native modules uses Debian Trixie armhf, with the same glibc, [ADR-0013](0013-release-and-updates.md)) and libgpiod v2, which we use through its `gpiomon` CLI ([ADR-0008](0008-buttons-and-reset.md)).
- **Node 22 LTS** on the Pi 2 and in development, with the **official `linux-armv7l` binary** from nodejs.org (not the Debian `nodejs`). Pin it in `.nvmrc`, `engines` and `packageManager` of the root `package.json`.
- Consequence for [ADR-0004](0004-persistence-and-secrets.md): in Node 22, `node:sqlite` is experimental (stability 1.1). We use **`better-sqlite3`**. Because v13 does not publish an armv7 prebuild, CI always compiles it for the release artifact ([ADR-0013](0013-release-and-updates.md)). **Note (2026-12-05):** the store now uses JSON files, not SQLite (owner decision, [ADR-0004](0004-persistence-and-secrets.md) note, card 1.14), so `better-sqlite3` is not necessary.
- **Before 2027-04-30**, it is necessary to choose one of these exits (decision of tano, with the deadline **2027-03-01**):
  1. Move to an ARMv8 board with a 64-bit OS (Pi 3/4/5 or **Pi Zero 2 W**) and a current Node LTS. Recommended.
  2. Pi 2 v1.2 with a 64-bit OS (not official).
  3. Stay on the Debian armhf Node 20/22, with the patches that Debian publishes.
- **Portability (RFP §12.3):** we interpret the "Pi Zero" target as **Pi Zero 2 W** (ARMv8, 512 MB). Confirm with tano in Phase 5 (RFP §18.1).

## Phase 0 — what to record

1. `cat /proc/cpuinfo`, `uname -m`, `cat /etc/os-release`: board revision and OS.
2. Install Node 22 armv7l, run a minimal HTTP server and measure the base RAM.
3. On the Pi, test `better-sqlite3` and `@resvg/resvg-js` compiled in the CI QEMU container ([ADR-0013](0013-release-and-updates.md)): make sure that they load and work. (Since 2026-12-05, `better-sqlite3` is not necessary: the store uses JSON files.)

## Open questions

- Exit before the EOL of Node 22 (see above).
