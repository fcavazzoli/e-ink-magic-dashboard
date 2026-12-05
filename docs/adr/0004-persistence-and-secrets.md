# ADR-0004 — SQLite and encryption of secrets

- **Status:** Proposed (the policy for backup and key recovery is still pending, RFP §18.15)
- **Date:** 2026-12-04
- **Related:** RFP §6.4, §13, §14; INV-002, INV-003, INV-013, INV-014, INV-019; [ADR-0010](0010-os-platform-and-node.md), [ADR-0013](0013-release-and-updates.md); [review](../review-2026-12-04.md)

> **Note (2026-12-05): the Database part is superseded.** tano (the owner) decided that the store uses **JSON files, not SQLite**. Reason: `better-sqlite3` v13 has no armv7 prebuild, and card 1.2 (CI, which must compile it) is not done; JSON files are the simplest store. Card 1.14 builds it in `apps/server`: one JSON file for each store in `dataDir`, repositories behind interfaces (so the store can change later), atomic writes (temporary file → `fsync` → `rename` → `fsync` of the folder), Zod validation on read, a `formatVersion` in `meta.json` in place of `PRAGMA user_version`, and a copy of the files to `dataDir/backup/` before a migration in place of `VACUUM INTO`. The details are defaults in [ADR-0018](0018-phase-1-implementation-defaults.md) (rows "JSON store …"), all **[PROPOSED]**. The section "Database" below stays as a record. The section "Secrets" does not change, and the vault stays blocked until [ADR-0006](0006-authentication-and-pairing.md) is accepted (AGENTS.md rule 14).

## Decision

### Database (superseded, see the note above)

- **SQLite with `better-sqlite3`** (Node 22 has `node:sqlite` only as experimental, [ADR-0010](0010-os-platform-and-node.md)). The queries are behind repositories in `apps/server`.
- **Compilation for the Pi (mandatory):** `better-sqlite3` v13 does not publish a `linux-arm` (armv7) prebuild. The last version with one was v12.12.0. Thus, CI compiles the native modules for the release artifact inside a QEMU `arm32v7` container with Debian trixie armhf (`arm32v7/debian:trixie`, the same glibc as Raspberry Pi OS Trixie; there is no official Raspberry Pi OS image) **[PROPOSED]** ([ADR-0013](0013-release-and-updates.md), [ADR-0018](0018-phase-1-implementation-defaults.md)). This is not an optional fallback: it is the only path. The Pi never compiles.
- `journal_mode=WAL`, `synchronous=NORMAL` (`FULL` in vault transactions), `foreign_keys=ON`, `busy_timeout`.
- **Migrations:** one single runner at start-up, after the backup ([ADR-0013](0013-release-and-updates.md)), inside one transaction. First SQL (`PRAGMA user_version`), then dashboard documents (`schemaVersion`), then widget instances (the `migrations` of each widget, [ADR-0011](0011-widgets-and-providers-as-plugins.md)). The runner writes the results back. If `user_version` is newer than the code (rollback), the server does not start and shows the reason.
- **Backups** with `VACUUM INTO`. Never copy the live file.
- **Atomic writes** of files (frame, images): temporary file → `fsync` → `rename` → `fsync` of the directory.
- **Snapshots in SQLite** (table `snapshots`), one row for each `SnapshotKey`, with the fields of `Snapshot` from [architecture §5](../architecture.md#5-core-contracts): `key`, `providerId`, `capabilityId`, `value` (`data`, `dataHash`, `observedAt`, `fetchedAt`, or `null` if no request was ever successful), `lastAttemptAt`, `lastError` and `seq`. In the table, `value` is a set of columns that can all be `NULL` together.
  - `dataHash` = sha256 of the canonical JSON of the data **[PROPOSED]** ([ADR-0018](0018-phase-1-implementation-defaults.md)).
  - Each request, successful or not, updates `lastAttemptAt` and `seq`. Each successful request **always** updates `fetchedAt` and sets `lastError` to `null`. This is a small write.
  - The system writes `data` and `dataHash` again **only if the hash** of the data changed.
  - A failed request keeps `value` (or keeps it `null` if no request was ever successful) and stores `lastError`.
  - The system discards a response with a `seq` lower than the stored one. The scheduler assigns the `seq` for each key.
- The last presented frame is on disk. The intermediate frames are in tmpfs.
- **Retention:** periodic pruning of `RefreshHistory` and `AuditEvent` by count and by age. Image cache with LRU, and deletion of the images that no snapshot references.

### Secrets

- AES-256-GCM with `node:crypto`, with a random 12-byte nonce for each record.
- **Keyring** `{ version → 32-byte key }` in a separate file. Each record stores its `keyVersion`.
- **[PROPOSED] Owner of the keyring: the service user, permissions `0400`.** The [RFP §6.4](../rfp.md#64-persistence) suggests a file owned by root. Reason for the change: the service must read the key without privilege escalation. A root owner gives no protection against a compromised root, which can read any file. Also, it would make it necessary to send each decryption through a privileged helper. With `0400` and the service user as owner, no other unprivileged user can read the file, and the process cannot write over it by accident.
- **AAD** = `connectionId` + field name (for example, `access_token`, `refresh_token`) + `keyVersion`. Thus, nobody can copy a secret to a different row or field.
- **Key generation:** only if there are no encrypted rows. If there are rows and the key is missing, the server starts in degraded mode: the connections show "re-authentication necessary". The system never generates a new key silently.
- **Rotation:** add the new key to the keyring → encrypt all rows again in one transaction → backup → remove the old key.
- **Factory reset** (when the policy is approved): to delete the keyring is the cryptographic erasure of the secrets.

## Limits (for the threat model)

- The key is on the same SD card as the DB: **a person who steals the SD card or has root can decrypt**. The encryption protects a copy or export of the DB alone.
- A backup of the DB without the keyring does not expose secrets. A restore needs both.
- A dashboard export includes only references to connections (INV-014).

## Open questions

- Policy for backup and key recovery (RFP §18.15).
