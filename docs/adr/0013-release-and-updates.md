# ADR-0013 — Release, update and rollback on the Pi

- **Status:** Proposed
- **Date:** 2026-12-04
- **Related:** RFP §12.2, §14; INV-016, INV-019; [ADR-0001](0001-monorepo-turborepo.md), [ADR-0004](0004-persistence-and-secrets.md), [ADR-0010](0010-os-platform-and-node.md); [review](../review-2026-12-04.md) D7

## Context

The plugins are compiled into the server, so each new widget or provider needs a new release on the Pi. To install dependencies and compile the monorepo on a Pi 2 with 1 GB is slow and can run out of memory. `turbo` does not publish an armv7 binary. The native modules (`better-sqlite3`, the rasterizer of [ADR-0003](0003-render-engine-and-process.md)) must be ARM builds. `better-sqlite3` v13 does not publish a `linux-arm` (armv7) prebuild: the last one was v12.12.0.

## Decision

1. **CI builds the artifact** when a version is tagged. The artifact contains the server bundle, the editor already built (static assets that the server serves) and the production `node_modules`. CI installs them in a QEMU `arm32v7/debian:trixie` container (there is no official Raspberry Pi OS image; Debian Trixie armhf has the same glibc 2.41 as the Pi, [ADR-0010](0010-os-platform-and-node.md)). Thus, the native modules are compiled for the Pi. **This is mandatory, not optional:** with no armv7 prebuilds, it is the only way to have `better-sqlite3` on the Pi (since 2026-12-05 the store uses JSON files and does not need `better-sqlite3`; the other native modules still need this build). Only the build scripts enabled in `allowBuilds` run ([ADR-0001](0001-monorepo-turborepo.md)). Result: `magicdashboard-<version>-armv7.tar.gz` with a checksum.
2. **On the Pi**, a script (`infra/scripts/update.sh`) downloads or receives the tarball, verifies the checksum and installs it in `/opt/magicdashboard/releases/<version>`.
3. **Atomic switch:** symlink `current` → new version; `systemctl restart`.
4. **At start-up:** DB backup with `VACUUM INTO`, migrations ([ADR-0004](0004-persistence-and-secrets.md)), health check. **Note (2026-12-05):** the store uses JSON files, not SQLite (owner decision, card 1.14). The backup is a copy of the store files to `dataDir/backup/`, written atomically before a migration, in place of `VACUUM INTO` ([ADR-0018](0018-phase-1-implementation-defaults.md)).
5. **Automatic rollback** if the migration or the health check fails: symlink to the previous version and restore the backup.
6. The system keeps the last 3 releases and their backups.

## Consequences

- The Pi never compiles and never runs `pnpm install`.
- The same artifact is usable for the Pi Zero 2 W only if CI builds it for arm64 ([ADR-0010](0010-os-platform-and-node.md)).

## Open questions

- Does the device look for updates automatically (GitHub Releases), or does a person update it manually? Proposal: manually in the MVP, and later with a command from the editor.
