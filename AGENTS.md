# AGENTS.md

Instructions for code agents (Claude Code, Codex and similar agents) that work in this repo.

## What this project is

A home device with a Raspberry Pi and a Waveshare 7.3" HAT (E) color e-paper display. The device shows configurable dashboards (Bitcoin price, weather, GitHub, Gmail). A Node.js backend on the Pi gets the data, stores the configuration and the secrets, and controls the display. The user configures all of it from a React editor in the browser of a different computer.

Widgets and providers are **plugins**: any dev can add one with a PR that makes a folder. This must stay easy. It is a priority of the project.

## Read before you write code

| Document | Purpose |
|---|---|
| [`docs/rfp.md`](docs/rfp.md) | Full specification and source of truth. Read all of it before the first task. |
| [`docs/architecture.md`](docs/architecture.md) | Components, repo structure, contracts and flows. |
| [`docs/design-patterns.md`](docs/design-patterns.md) | Which design pattern the project uses where, and which patterns it avoids on purpose. |
| [`docs/review-2026-12-04.md`](docs/review-2026-12-04.md) | Review by 10 reviewers: corrected errors and the reasons. |
| [`docs/plan.md`](docs/plan.md) | Phases, cards and acceptance criteria. What is blocked and why. |
| [`docs/adr/README.md`](docs/adr/README.md) | Index of decisions with their status (Accepted, Partly accepted, Proposed, Pending, Superseded by). |
| [`docs/hardware/pinout.md`](docs/hardware/pinout.md) | Single list of pins (reject and warn) and wiring. |

## Rules that you cannot change

1. **Obey the invariants `INV-001..INV-020`** of [RFP §4](docs/rfp.md#4-invariants-rules-that-the-implementation-must-obey). If a task contradicts them, stop and propose an ADR.
2. **Do not invent pending decisions.** Do not implement items marked **[PENDING]** in the RFP or with the status *Pending* in `docs/adr/`. If it is necessary to continue, propose a reversible default in a new ADR with the status *Proposed*, and tell the owner.
3. **Keep confirmed, proposed and pending items separate** in code, docs and PRs. Do not show a proposal as a decision.
4. **Contracts and mocks first, hardware after.** Only `packages/display` and the `ButtonInput` adapter know about GPIO, SPI and the LCD. Use the libgpiod v2 tools (`gpiomon`) for GPIO, see [ADR-0008](docs/adr/0008-buttons-and-reset.md). **The buttons are optional:** nothing on the critical path depends on them. The editor or the API can also start each button action.
5. **Only the `RefreshCoordinator` touches the display**, through the `DisplayProfile`. Each refresh ends in `sleep()`, also on errors. The minimum time between e-paper refreshes is 180 s, also in integration tests.
6. **Only a `DisplayProfile` assembles the combination** of adapter, color pipeline, refresh policy and theme ([ADR-0012](docs/adr/0012-display-profile.md)). Do not mix parts of different profiles.
7. **Modules tell other modules with events, not with direct calls.** A module publishes on the bus. A module that needs the event subscribes ([ADR-0005](docs/adr/0005-refresh-coordinator.md)).
8. **Buttons, the API and system tasks emit commands.** They never do the action directly. A new action is a new `Command` with one handler. Destructive commands require `confirmed`. The internal timers of the coordinator (cooldown, coalescing, maintenance) do not emit commands: they are part of its state machine ([ADR-0005](docs/adr/0005-refresh-coordinator.md)).
9. **Secrets:** never in the frontend, in read responses, in logs, in events, in URLs or in exports. The SDK applies the auth. But a provider runs in the same process and is **trusted code**: review it as trusted code.
10. **No generic shell:** system operations (Wi-Fi, reboot) go through a helper with fixed commands.
11. **Pi 2 first:** Node 22, 32-bit ARM, 1 GB ([ADR-0010](docs/adr/0010-os-platform-and-node.md)). Do not add heavy or native dependencies before you make sure that they run there. The Pi never compiles: it gets an artifact from CI ([ADR-0013](docs/adr/0013-release-and-updates.md)). Do not claim compatibility with a different board before you test it.
12. **Do not assume** that the HAT (E) is an HDMI framebuffer or that it supports partial refresh. The E6 encoding comes from the official driver ([ADR-0009](docs/adr/0009-e6-format-hat-e.md)). Reserved pins and pins to avoid: [`docs/hardware/pinout.md`](docs/hardware/pinout.md).
13. **Time:** use `clock.monotonicNow()` for cooldowns, timers and backoff. The Pi has no hardware clock. Do not use `Date.now()` directly.
14. **Do not implement** the vault, connections or destructive commands until [ADR-0006](docs/adr/0006-authentication-and-pairing.md) is accepted.

## Widgets and providers (plugins)

Full guide for contributors: [`docs/plugins.md`](docs/plugins.md) (card 1.37). The design: [ADR-0011](docs/adr/0011-widgets-and-providers-as-plugins.md). Widgets use the `el()` element helper of their folder, not JSX.

- **A widget is a folder** in `packages/widgets/src/<id>/`. **A provider** is a folder in `packages/providers/src/<id>/`. Make them with `pnpm gen widget|provider|capability <id>` (card 1.36). This command also registers them in alphabetical order and adds the entry to `plugins.snapshot.json`. A new widget has no golden images: run `pnpm golden:update` after it (its golden test fails with `golden-missing` until then). A new capability needs a review by the maintainer. `pnpm turbo gen` is not available: `@turbo/gen` needs an `allowBuilds` entry for `esbuild` (ADR-0018, row "Plugin generators").
- **Widgets:** a pure function `({ data, config, size, theme, assets, ctx }) → JSX` that obeys the Satori rules of ADR-0011 (inline styles, `<img>` with a size, only fonts from `packages/fonts`, [ADR-0016](docs/adr/0016-fonts-and-themes.md)). No hooks, no state, no network, no Node APIs, no `Date` (use `ctx.now` and `fmt`), no `dangerouslySetInnerHTML`, no imports of other widgets. Each slot arrives as a `SlotState` (unbound/loading/ok/stale/error). In a required slot, the widget sees only ok/stale. Images come only through `assets`. Colors come only from `theme` tokens.
- **Providers:** they only request and normalize. They use the `http` that they receive, never the global `fetch`, and they only go to the `hosts` of their manifest. They declare `quota`, `auth` and `configSchema`. The SDK applies timeouts, retries, quota, validation and auth: do not implement them again. Record responses only with `pnpm record` (it redacts credentials).
- **A widget and a provider do not know each other**: a capability of `packages/capabilities` connects them. The capability defines the query, the data, the field semantics and the examples. Changes to capabilities must only add (optional data, queries with a default). An incompatible change is a new capability. To add or change a capability, a review by the maintainer is necessary.
- **To change or remove a plugin**, a migration (`config` and `bindings`) and a fixture of the previous version are necessary. CI checks this.
- Each file in `assets/` declares its license.
- A provider `manifest.ts` must not import network code: the editor uses it.
- Each widget and each provider must pass the kit of `packages/plugin-testing` (full and minimal examples, loading/stale/error/unbound, glyphs, theme colors, migrations, golden images made in the pinned container; recorded responses, 401/429/timeout, hosts).

## How to write code

- **The safest and simplest way.** Use what exists (the Node standard library, established libraries) before you write your own code. Do not add abstractions without a second consumer.
- **Monorepo with Turborepo** ([ADR-0001](docs/adr/0001-monorepo-turborepo.md)). Apps go in `apps/`, packages go in `packages/` ([ADR-0011](docs/adr/0011-widgets-and-providers-as-plugins.md)). A package only imports what its `package.json` declares. ESLint enforces the boundaries between folders. Exception: the repository tests in `tests/` and the scripts in `tools/` can import the source of a package by relative path ([ADR-0018](docs/adr/0018-phase-1-implementation-defaults.md), row "Font and theme tests").
- **Patterns as functions.** In TypeScript, write Strategy, Template Method and Factory with functions and objects, not with class hierarchies. No Singletons: the composition root of the server makes and injects the instances. See [design-patterns.md](docs/design-patterns.md).
- **Strict TypeScript.** Validate with Zod only at the edges (HTTP requests, provider responses, DB reads). Inside the system, trust the types. Do not repeat validations that the compiler already guarantees.
- **Schema or API changes** must have a migration and tests (INV-019).

## Tests

- Test **observable behavior**, not coverage. A test describes a thing that the user or the system sees: "two requests in 10 s cause only one refresh", "the secret does not show in the response".
- **No tautological tests:** do not check that a mock returns what you configured it to return. Do not repeat the implementation in the test.
- Use the injected `Clock` for time. Never use a real `sleep` in tests.
- The state machine of the coordinator is a pure function: test it with events, without hardware.
- Each new provider must pass `testProvider` of `packages/plugin-testing`. Each new display is a `DisplayProfile` ([ADR-0012](docs/adr/0012-display-profile.md)) that does not duplicate dashboard logic.
- Golden images: make and update them only with `pnpm golden:update` (it runs in the pinned container; there is no CI).

## Commands

Use Node 22 (`.nvmrc`: 22.22.3) and pnpm 11.29.0 (`packageManager` of `package.json`). With a Node version outside `engines.node` (`>=22.18.0 <23`), `pnpm install` fails (`engineStrict`). For example, Node 22.17 also fails. Node 22.18 is the first Node 22 version that runs the `.ts` scripts in `tools/` directly (type stripping on by default).

These commands work now:

```bash
nvm use                                     # Node 22.22.3 from .nvmrc
pnpm install --frozen-lockfile              # install with the lockfile, no changes
pnpm turbo build test typecheck lint        # all packages + the repo tests in tests/
pnpm turbo test --filter @magicdashboard/core   # one package only
pnpm add --filter @magicdashboard/<pkg> <dep>   # writes an exact version (saveExact)
pnpm licenses:check                         # each file in an assets/ folder has an entry in its licenses.json
pnpm fonts:subset <folder>                  # make the subset fonts of packages/fonts from the static Inter TTF files
pnpm render <dashboard.json> --now <iso>    # 800×480 PNG of a dashboard with mock data (example: apps/server/scripts/examples/price.json)
pnpm dev:server                             # the server on this machine with mock data: PNG in .dev-data/frame.png, API on http://127.0.0.1:8080/api, built editor on http://127.0.0.1:8080/ (cards 1.24, 1.25, 1.28)
pnpm --filter @magicdashboard/widgets test <id>  # the tests of one widget, with the plugin-testing kit and its golden images (card 1.35)
pnpm golden:update                          # make the golden images (widgets, and the frame of card 1.38) again in the pinned container (needs Docker, card 1.35)
pnpm gen widget <id> [--capability <id>]    # make and register a widget (also: gen provider <id> [--capability <id>] [--host <host>], gen capability <id>; card 1.36)
pnpm preview <widget>                       # PNGs of a widget with its examples at the min, default and max sizes, in .preview/<widget>/; --config <json> for its configuration (card 1.36)
pnpm record <provider>                      # record redacted responses to recordings/<capability>.jsonl; credential from MAGICDASHBOARD_RECORD_TOKEN, --token-env or --token-file (card 1.36)
pnpm golden:check                           # compare the golden images in the container; a failure writes the diff to .golden-diff/<id>/ (a frame: .golden-diff/_frames/)
pnpm --filter @magicdashboard/editor dev    # the editor with Vite and HMR on http://localhost:5173, /api forwarded to the server (card 1.28)
pnpm e2e                                    # build, then the Playwright E2E tests of e2e/ (card 1.28; the offline test of card 1.38); not part of pnpm turbo test
pnpm artifact:armv7                         # build, then the armv7 artifact for the Pi in artifacts/ (needs Docker, card 1.39); not part of pnpm turbo test
pnpm artifact:armv7:check [file]            # start the artifact in the armv7 runtime container and check /api/health, / and the three rasterizers (needs Docker, cards 1.39 and 1.40)
pnpm artifact:armv7:bench [file]            # smoke run of the rasterizer benchmark from the artifact in the armv7 runtime container (QEMU: the times are not valid; card 1.40, benchmark branch only)
node apps/server/dist/bench/main.js --smoke # the rasterizer benchmark on this computer after pnpm turbo build (card 1.40, benchmark branch only); on the Pi without --smoke: docs/hardware/checklist.md item 3
```

`pnpm gen`, `pnpm preview` and `pnpm record` (card 1.36, ADR-0018, rows "Plugin generators", "pnpm preview" and "pnpm record"): `pnpm gen` builds `packages/capabilities`, then writes the plugin from a template, its registry line and its `plugins.snapshot.json` entry; it writes nothing when a check fails. `pnpm preview` uses the real renderer with the theme of the file profile, a fixed time (`--now`, default `2026-12-04T12:00:00Z`) and a gray placeholder for data images. `pnpm record` runs the provider once through the SDK runner with the `http` of the server (HTTPS to the manifest hosts only; the loopback client is only for tests); the credential comes from an environment variable or a file, never from an argument; each copy of it (also URL-encoded) is `REDACTED`, and the CLI writes nothing if a copy is still in the output or the provider gave no valid data.

`pnpm render` builds the packages that it needs, runs the mock providers and writes `<dashboard file name>.png` in the current folder (`--out <file.png>` to change it). Options: `--profile file` (the only profile now: `hat-e` is deferred), `--locale` (default `en-US`) and `--time-zone` (default `UTC`). It never reads the machine time and never touches a display.

`pnpm dev:server` runs the server on this machine (card 1.24): file profile, mock providers, development clock on macOS (each start is a new `bootId`, ADR-0018 row "Clock of the host"). It builds the server, saves the example dashboard `apps/server/scripts/examples/price.json` when the store is empty, and writes each frame to `<dataDir>/frame.png`. It serves the HTTP API of card 1.25 on `bindHost`:`port` (default `http://127.0.0.1:8080/api`, for example `curl http://127.0.0.1:8080/api/health`) and writes that URL to stderr. The API accepts only a `Host` and an `Origin` of `allowedHosts`, and a mutation only with `Content-Type: application/json` (ADR-0018, row "API request checks and their order"). Stop it with Ctrl+C (SIGINT) or SIGTERM. `pnpm --filter @magicdashboard/server start` runs the built server (`dist/main.js`) without the seed. The configuration is a JSON file and environment variables (ADR-0018, rows "Server configuration" and "Configuration fields"):

| Environment variable | Field | Default in development |
|---|---|---|
| `MAGICDASHBOARD_CONFIG` | path of a JSON config file with the fields below | none (in production: `/etc/magicdashboard/config.json`) |
| `MAGICDASHBOARD_DATA_DIR` | `dataDir` (absolute) | with `pnpm dev:server`: the `dataDir` of the `MAGICDASHBOARD_CONFIG` file if there is one (then required in it), else `.dev-data/` in the repo root; required otherwise |
| `MAGICDASHBOARD_PORT` | `port` | `8080` |
| `MAGICDASHBOARD_BIND_HOST` | `bindHost` | `127.0.0.1` |
| `MAGICDASHBOARD_ALLOWED_HOSTS` | `allowedHosts` (comma-separated) | `localhost,127.0.0.1` |
| `MAGICDASHBOARD_PROFILE` | `profile` (only `file`: `hat-e` is deferred) | `file` |
| `MAGICDASHBOARD_SIMULATE_HAT_E` | `simulateHatE` (`true` or `false`: the 180 s policy) | `false` |
| `MAGICDASHBOARD_EDITOR_DIR` | `editorDir` (absolute, optional): the folder of the editor build | the `dist` folder of `@magicdashboard/editor` |

The server serves the production build of the editor (`apps/editor/dist`, `vite build`) at `/` with the strict CSP of ADR-0011; each path that is not a file and not under `/api` gets `index.html` (ADR-0018, row "Editor files on the server"). For development with HMR, run `pnpm dev:server` and, in a second terminal, `pnpm --filter @magicdashboard/editor dev`: Vite serves the editor on `http://localhost:5173` (`MAGICDASHBOARD_EDITOR_PORT`) and forwards `/api` to `MAGICDASHBOARD_API_URL` (default `http://127.0.0.1:8080`). The dev server sends a different CSP that allows Vite: a nonce for the inline React refresh preamble and the injected styles, and `ws://` on its own origin for HMR (ADR-0018, row "CSP in development").

`pnpm e2e` runs the Playwright tests of `e2e/` with `@playwright/test` 1.60.0 and its Chromium (revision 1223) from the Playwright cache. It starts the built server and the Vite dev server on free local ports. It never downloads a browser: if the browser is missing, `pnpm exec playwright install chromium` installs the version of the lockfile (ADR-0018, row "Editor E2E").

`pnpm artifact:armv7` (card 1.39, ADR-0018, rows "armv7 container", "armv7 artifact" and "armv7 artifact check") removes the `dist` folders and builds the server and the editor on this computer (no turbo cache), copies only the tracked files (`git ls-files`) and the `dist` folders into the armv7 container, then runs `pnpm deploy --prod` of the server in the armv7 container of `infra/armv7/` (Debian trixie armhf and the official Node 22 `linux-armv7l` binary, under QEMU), so the armv7 native binaries (`@resvg/resvg-js-linux-arm-gnueabihf`) come in. It writes `artifacts/magicdashboard-<version>-armv7.tar.gz` and its `.sha256` (`artifacts/` is not in git). The version ends in `-dirty` when a tracked file has changes or `apps/` or `packages/` has an untracked file. `pnpm artifact:armv7:check` starts the newest artifact (or the file that you give) in a new runtime container, as an unprivileged user in production mode, on a free local port. There is no CI: these commands are local. The steps on the Pi are in [`docs/hardware/checklist.md`](docs/hardware/checklist.md) (item 2).

The rasterizer benchmark (card 1.40, ADR-0018 row "Rasterizer benchmark") is only on the branch `card/1.40`, which is not merged into `master` until the Pi results choose the rasterizer (ADR-0003 is still pending). `node apps/server/dist/bench/main.js` (in the artifact: `node app/dist/bench/main.js`) measures `@resvg/resvg-js`, `@resvg/resvg-wasm` and `sharp` in new processes and writes a JSON file and a table. Only the numbers of the Pi 2 are valid; a run on this computer or under QEMU must use `--smoke`.

The kit of `packages/plugin-testing` (card 1.35, [ADR-0018](docs/adr/0018-phase-1-implementation-defaults.md), rows "Widget kit" to "Welcome frame and its golden image"): `testWidget` and `testGoldens` for a widget, `testProvider` for a provider (recordings in `recordings/*.jsonl`, one redacted request/response pair for each line), and the plugin check against `packages/widgets/plugins.snapshot.json` and `packages/providers/plugins.snapshot.json`. A new or changed widget or provider changes its snapshot entry in the same PR; a removal removes the entry (the maintainer approves that line). A widget at version N needs `migrations[2..N]` and `fixtures/v<n>.json` for each version `1..N-1`. The golden images (`__golden__/<case>.png`) are made only with `pnpm golden:update`, in `node:22-bookworm-slim` pinned by digest on `linux/amd64`. `pnpm turbo test` also compares them on the host (the host images are equal to the container images); tolerance 0.1 % of different pixels; a failure writes `<case>.actual.png` and `<case>.diff.png` to `.golden-diff/<id>/`. There is no CI: these checks are local.

`pnpm turbo test` also runs the repo tests in `tests/` (for example, the `allowBuilds` check, the license check of the assets, the glyph coverage of the fonts and the check that the editor bundle has no provider runtime; for that check, it builds the editor first). Run them through pnpm: they use the pnpm that runs them.

A dependency with an install script must be in `allowBuilds` of `pnpm-workspace.yaml`, or `pnpm install` fails with `ERR_PNPM_IGNORED_BUILDS`. To add an entry, a review by the maintainer is necessary ([ADR-0001](docs/adr/0001-monorepo-turborepo.md)).

These commands are planned. They are **not available yet**:

```bash
pnpm turbo dev                 # server + editor in development mode in one command (cards 1.24, 1.28); for now `pnpm dev:server` and `pnpm --filter @magicdashboard/editor dev`
pnpm turbo gen widget|provider|capability   # blocked: @turbo/gen depends on esbuild, which needs an allowBuilds entry (maintainer review); use `pnpm gen` (card 1.36)
```

## Git and PRs

- GitHub account: **fcavazzoli**. Repo: `fcavazzoli/e-ink-magic-dashboard`.
- **Do not sign commits** in this repo (`commit.gpgsign false`).
- Push over SSH with the alias `github.com-fcavazzoli`: `git push git@github.com-fcavazzoli:fcavazzoli/e-ink-magic-dashboard.git <branch>`. The 1Password keys authenticate with a different account that has no write permission.
- One branch for each card. Commits in English with a conventional prefix (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
- The description of each PR states: **scope, changed contract, tests, hardware risk and acceptance criteria** (RFP §19.15). If the PR touches a decision, it links the ADR. A widget or provider PR includes screenshots from `pnpm preview`. The template is [`.github/pull_request_template.md`](.github/pull_request_template.md); the rules for contributors are in [`CONTRIBUTING.md`](CONTRIBUTING.md).
- [`.github/CODEOWNERS`](.github/CODEOWNERS) names the maintainer for capabilities, providers, plugin snapshots, dependencies, the security areas and `docs/adr/`. It enforces nothing: there is no branch protection (card 1.37).
- A change to an asset, a trust boundary or a security control updates [`docs/security/threat-model.md`](docs/security/threat-model.md) in the same PR.

## Available skills

`.claude/skills/` has third-party skills pinned to specific versions. Use them when they apply:

| Skill | When |
|---|---|
| `react-best-practices`, `composition-patterns` | React editor code |
| `frontend-design`, `web-design-guidelines` | UI design of the editor and of the widgets |
| `webapp-testing`, `playwright`, `frontend-testing-debugging` | E2E tests of the editor |
| `security-best-practices` | Vault, auth, API, privileged helper |
| `writing-guidelines` | Documentation and ADRs |

The skills `react-best-practices` and `composition-patterns` apply to the widgets, with one exception: widgets do not use hooks or state (Satori does not support them).

## Language

Documentation, ADRs and PR descriptions are in English that follows ASD-STE100 (Simplified Technical English). Code identifiers, commit messages, branch names and PR titles are in English.
