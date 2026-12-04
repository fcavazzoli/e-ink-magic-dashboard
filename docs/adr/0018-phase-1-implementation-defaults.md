# ADR-0018 — Phase 1 implementation defaults

- **Status:** Proposed
- **Date:** 2026-12-04
- **Related:** [plan](../plan.md); AGENTS.md rules 2, 3 and 11; [ADR-0003](0003-render-engine-and-process.md), [ADR-0011](0011-widgets-and-providers-as-plugins.md)

## Context

The Phase 1 cards must choose libraries and small behaviors that no ADR decides. AGENTS.md (rule 2) requires that each reversible default is in a *Proposed* ADR, not only in the plan. This ADR collects them in one place. tano can change any of them without a rework of the card that uses it.

## Decision

All **[PROPOSED]**:

| Topic | Default | Card | Why | Alternative if it does not work |
|---|---|---|---|---|
| Node and pnpm versions | `.nvmrc` = `22.22.3`; `engines.node` = `>=22.13.0 <23`; `packageManager` = `pnpm@11.29.0`; `engineStrict: true` in `pnpm-workspace.yaml`, so an install with a different Node version fails | 1.1 | 22.13 is the lowest version that ESLint 10 and Vitest 5 accept. pnpm 11 is the version that has `allowBuilds` ([ADR-0001](0001-monorepo-turborepo.md)) | — |
| Tool versions | Exact versions (`saveExact: true`): TypeScript 6.0.3, ESLint 10.16.0, typescript-eslint 8.74.0, Vitest 5.1.2, Vite 8.4.1 (peer of Vitest), Turborepo 2.11.13, `@types/node` 22.20.7 | 1.1 | TypeScript 7 is available, but typescript-eslint 8.74 accepts only TypeScript `<6.1`. `@types/node` follows Node 22 | TypeScript 7 when typescript-eslint supports it |
| Zod version | `zod` 4.6.7 (exact), the only runtime dependency of `packages/types` | 1.3 | The contracts of [architecture §5](../architecture.md#5-core-contracts) use Zod 4 (`z.url`, `z.enum` of a tuple); pure JS, no install script (rule 11) | A different Zod 4 minor version |
| Contracts files in `types` | The block of [architecture §5](../architecture.md#5-core-contracts) is split into one file per section (`ids`, `frame`, `theme`, `render`, `dashboard`, `clock`, `display`, `commands`, `events`); `src/index.ts` re-exports them. `Brand` is not exported | 1.3 | Small files that are easy to review; the public API is the same as the block | One file |
| Package build | Each package compiles `src` to `dist` with `tsc` and exports `./dist/index.js` (with `.d.ts`); Turborepo builds the dependencies before `typecheck` and `test` | 1.1 | The server artifact for the Pi needs compiled JavaScript ([ADR-0013](0013-release-and-updates.md)); no bundler | Packages that export the TypeScript source directly |
| Shared tool configuration | One `tsconfig.base.json` (`strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `NodeNext`) and one `eslint.config.js` (flat config) at the root, with no config package | 1.1 | Only one consumer for each file at this time | A `packages/config` package |
| Repository tests | Tests of the repo configuration in `tests/` at the root, run by Turborepo as root tasks (`//#test`, `//#lint`, `//#typecheck`). The first one checks that `allowBuilds` blocks install scripts | 1.1 | They are not part of a package | — |
| HTTP server | Fastify, with Zod schemas on the routes | 1.25 | Integrated validation and size limits, lightweight, pure JS | `node:http` + minimal router |
| Logger | pino, with `redact` for credentials | 1.16 | Structured logs, fast, pure JS, redaction by path | A custom logger on `console` |
| Server configuration | JSON file (`/etc/magicdashboard/config.json`) + environment variables that override it, validated with Zod at start-up | 1.24 | Editable without a rebuild; a config error fails at start-up, not later | Environment variables only |
| Editor router | React Router (SPA mode) | 1.28 | Standard, no render server | TanStack Router |
| Drag and resize | dnd-kit | 1.29 | Accessible (keyboard), maintained | `react-rnd` |
| Ids of the mock providers | The variant is in the id: `mock:<capabilityId>` returns the `full` example; `mock:<capabilityId>:minimal` returns the `minimal` example; `mock:<capabilityId>:error` fails with a 5xx (`upstream`); `mock:<capabilityId>:slow` returns the `full` example after 5 s | 1.9, 1.31, 1.33 | The editor always has data, the id does not conflict with real providers, and the user chooses a variant as any other provider, with no extra options in the binding | A `variant` option in the binding query |
| Image decode and resize | The `rasterize` port of the renderer: an SVG with `<image>` at the target size (resvg reads PNG, JPEG, GIF and WebP) + `fast-png` to encode | 1.20 | No new native dependency on the Pi 2 (rule 11) | `sharp` (armv7 prebuild, verify in 0.7) |
| Delete the active dashboard | When the system receives `dashboard.deleted` for the active dashboard, it emits `dashboard.activate` with the next dashboard in the order (through an injected `dispatch` port, so 1.18 does not depend on 1.23). If no dashboard remains, the active dashboard becomes `null`, and the server creates and activates the welcome dashboard (1.27) | 1.18, 1.27 | The panel always has a dashboard, and the activation goes through the same command as the API | Card 1.23 does the reactivation |
| `device.showStatus` | Shows the system dashboard and returns to the previous one at the next refresh request, or after 10 min, at the first of the two | 1.26 | With a cooldown of 180 s, a return "after 60 s" would not be visible | Return only with a different command |
| CoinGecko without an API key | The demo plan with no key does not depend on the vault: this breaks the vault ↔ provider cycle | 2.8 | Allows a real provider before [ADR-0006](0006-authentication-and-pairing.md) | Wait for ADR-0006 |
| armv7 build container | Debian trixie armhf (`arm32v7/debian:trixie`) under QEMU: there is no official Raspberry Pi OS image, and the glibc is the same as in Trixie | 0.7, 1.39 | Same ABI as the Pi, with no dependency on an unofficial image | Raspberry Pi OS armhf image made manually from its rootfs |
| Phase 0 data in the repo | `measuredRgb` in `packages/display/src/hat-e/measured.json`; indices → bytes fixture (image with colors of the nominal palette, sent through `getbuffer` of the Python driver) in `packages/display/src/hat-e/__fixtures__/` | 0.5, 0.6, 3.1 | They are next to the HAT E profile that uses them | — |
| Asset licenses | Each `assets/` and `packages/fonts` has a `licenses.json` with the SPDX id and the origin of each file; CI fails if a file has no entry | 1.2 | A machine can verify it | One `LICENSES.md` for each folder, reviewed manually |
| Location of the `pnpm render` CLI | `apps/server/scripts`; it runs the mocks with the provider SDK and never creates an adapter (lint rule) | 1.13 | Uses the server composition again, with no access to the panel | Separate `apps/cli` package |
| `hat-e` preview as PNG | Each index of the `IndexedFrame` is painted with its `measuredRgb` (equal to `nominalRgb` until card 0.5) | 1.13, 1.32 | It is the nearest result to the real panel | Paint with `nominalRgb` |
| Unsynced clock indicator | `renderWidget` draws it in a corner of each tile | 1.8 | The widget does not have to remember to show it | One global indicator on the frame |
| Provider timeout and retries in Phase 1 | Timeout of 10 s, no retries (the SDK retries come in 2.7) | 1.9 | The minimum that does not block the scheduler; the scheduler sends a failed request again at the next interval of the key | Minimal retries from Phase 1 |
| Limits of the SDK `http` | Timeout 10 s, response of up to 2 MB, up to 3 redirects; injectable DNS resolver (an own `lookup` that validates the IP of the connection, no TOCTOU); loopback allowed only through a test option | 1.17, 1.36 | Small limits for a Pi 2; testable offline | Adjust for each provider in the manifest |
| Renderer allowlist | Elements: `div`, `span`, `img`, `svg`, `path`, `circle`, `rect`, `line`, `polyline`, `g`, `text`. Attributes: `style`, `width`, `height`, `src` (only from `assets`), `d`, `viewBox`, `fill`, `stroke`, `strokeWidth`, `x`, `y`, `cx`, `cy`, `r`, `points` | 1.10 | What the planned widgets use, nothing more | Extend by PR with a review by the maintainer |
| Theme color check | The check reads the `style` props (and `fill`/`stroke`) of the JSX tree and looks for colors that are not theme tokens; it does not examine pixels | 1.10, 1.35 | Anti-aliasing and dithering make intermediate colors that are not errors | Compare pixels with a tolerance |
| Provider catalog in `core` | A port that `core` owns: `ProviderCatalog { provides(providerId, capabilityId): boolean }`, injected; `core` does not import `sdk/provider` or `sdk/manifest` | 1.12 | Obeys the dependency table of [architecture §4](../architecture.md#permitted-dependencies) | — |
| Unknown widget on save | The system keeps it only if it did not change from the stored version; it rejects a new or changed unknown instance | 1.12 | A removed widget is not lost, and the system does not accept data that nobody can validate | Reject each dashboard with an unknown widget |
| Hashes | `dataHash` = sha256 of the canonical JSON of the data; frame hash = sha256 of the bytes of the final frame ([ADR-0005](0005-refresh-coordinator.md)) | 1.19, 1.22b | `node:crypto`, no dependencies; the canonical JSON already exists for `snapshotKey` | — |
| Image cache | Maximum size = largest `size.max` of the widgets (800×480); total limit 32 MB with LRU; served through `GET /api/assets/:hash` | 1.20, 1.25 | Fits easily on the SD card and in the RAM of the Pi 2 | Configurable limit |
| Scheduler | Inactive dashboards: no requests. When a dashboard becomes active, the scheduler requests its expired keys immediately. Margin = `minIntervalMs` of the profile + 30 s. Jitter from 0 to 30 s. An interval made longer by the quota shows in `schedule.warnings` of `GET /api/display/state` (it is not a `DomainEvent`) | 1.21 | Saves quota and network; the editor sees the warning with no other channel | Low rate for inactive dashboards |
| Command dispatcher result | `{ ok: true } \| { ok: false; code: 'unknown' \| 'unconfirmed' \| 'invalid' \| 'failed'; message: string }` | 1.23, 1.25 | The API translates each code to an HTTP status with no exceptions | Typed exceptions |
| Configuration fields | `port`, `bindHost` (`127.0.0.1` in development), `allowedHosts`, `dataDir`, `profile`, `simulateHatE` | 1.24 | The minimum to start on the PC and on the Pi | — |
| SPI lock between processes | Pidfile created with `O_EXCL` in `/run/magicdashboard` (in development, inside `dataDir`); the system replaces a pidfile of a dead process | 1.24 | Pure JS, no native module (rule 11) | `flock` through a child process |
| `ButtonInput` interface | `{ start(onEvent), stop() }`, events `{ button, kind: 'short' \| 'long' }`; the pure debounce function of 2.18 is behind the adapter | 1.24, 2.18 | The composition root does not see raw edges | Raw `press`/`release` events ([ADR-0008](0008-buttons-and-reset.md)) |
| API routes, limits and auth | Routes from the note of 1.25 in the [plan](../plan.md); SSE on `/api/events`, which sends the current state (ids only) on reconnection; body of up to 256 KB; 60 requests per minute for each IP; auth middleware that today allows all requests, marked `TODO(ADR-0006)` | 1.25 | Covers what the editor uses in Phase 1, before [ADR-0006](0006-authentication-and-pairing.md) | — |
| Ids | UUID v4 with `crypto.randomUUID`, generated by the server (dashboard on create; new instance without `instanceId` on save); `GET /api/data/:instanceId` looks in the active dashboard or in `?dashboardId=` | 1.25, 1.29 | No dependencies; no conflicts between dashboards | ULID |
| Default binding | When the user adds a widget, each slot is bound to `mock:<capability>` | 1.29, 1.30 | The widget shows data immediately, and the user can edit the query before choosing a provider | Slot `unbound` until the user chooses |
| Locale and time zone | `DeviceSettings.locale` = `es-AR`; `timeZone` = the system time zone ([architecture §5](../architecture.md#other-rules)) | 1.18 | It is the language and region of the project docs | — |
| CSP in development | `script-src 'self'` plus the origin of the Vite dev server; `connect-src` with `ws:` for HMR. In production, the strict CSP of [ADR-0011](0011-widgets-and-providers-as-plugins.md) | 1.28 | Vite does not work with the production CSP | — |
| rjsf validator | A custom validator that calls `safeParse` of the Zod schema, with no `new Function` ([architecture §6](../architecture.md#editing)) | 1.30 | `@rjsf/validator-ajv8` compiles with `new Function` and breaks the strict CSP | ajv in standalone mode, precompiled at build time |
| Provider recordings | JSON lines: one line for each request/response pair, already redacted | 1.35, 1.36 | Readable diffs in the PRs; gitleaks reads them | HAR |
| Golden images | Tolerance of 0.1 % different pixels; `node:22-bookworm-slim` container pinned by digest | 1.35 | Same result in CI and in `pnpm golden:update` | Tolerance by color |
| Welcome dashboard | Shows the administration URL as text until [ADR-0007](0007-onboarding-wifi.md) | 1.27 | Works with no onboarding and no QR | QR code |
| Benchmark dashboard | `docs/examples/benchmark.json`: `price` ×4 + `welcome` | 1.40 | Several tiles with image and text, as a real dashboard | — |
| Failure detection on update | `update.sh` examines the exit code of the migration and waits up to 60 s for the health check | 1.41 | The Pi 2 starts slowly; 60 s covers a cold start | More time if the benchmark requires it |
| systemd watchdog | `systemd-notify` through `execFile` with `NotifyAccess=all`, no native module | 2.2 | Rule 11: nothing new that is native | `sd-notify` module (native) |

The coordinator defaults (coalescing window of 10 s, 1 attempt + 3 retries at 180/360/720 s) and the panel simulation flag (`simulateHatE`: file profile with the 180 s policy) are in [ADR-0005](0005-refresh-coordinator.md) and [ADR-0012](0012-display-profile.md). The rasterizer defaults are in [ADR-0003](0003-render-engine-and-process.md). Fonts, themes and dithering are in [ADR-0016](0016-fonts-and-themes.md).

## Consequences

- Each card that uses a default links to it here. To change a default, edit this table and the card, not the design. Add to this table each new numeric value that no card or ADR sets.
- Each new library obeys rule 11: pure JS, or verified on armhf (card 0.7).

## Open questions

- None, other than that tano accepts or changes each row.
