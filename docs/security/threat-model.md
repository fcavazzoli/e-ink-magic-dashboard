# Threat model

This document tells what Magic Dashboard protects, from which attackers, with which controls, and which risks stay. It is the threat model that [RFP §13](../rfp.md#13-security-and-privacy) and the [review of 2026-12-04](../review-2026-12-04.md) (finding S7) ask for. It uses only the RFP, the ADRs and the code on the branch of card 1.37 (2026-12-06). It decides nothing: each control has the status of its source, and the pending items stay pending.

## How to read the status of a control

Each control has two separate labels. Do not mix them:

- **Decision**: *Confirmed* (an invariant of [RFP §4](../rfp.md#4-invariants-rules-that-the-implementation-must-obey), a requirement of [RFP §13](../rfp.md#13-security-and-privacy), a project rule of [`AGENTS.md`](../../AGENTS.md), or an *Accepted* ADR), *Proposed* (a reversible default, mostly in [ADR-0018](../adr/0018-phase-1-implementation-defaults.md); also the restrictions that the Pending ADR-0006 lists, and the proposals of the [review](../review-2026-12-04.md) and of the architecture that no Accepted ADR includes) or **PENDING** (no decision; do not implement it).
- **Code**: *In code* (the file is given), *Planned* (a card or an ADR describes it, the code does not exist) or *Not started* (no card).

A control that is *Planned* or *Not started* gives no protection today.

## What the system protects

The assets, from the most sensitive:

| Asset | Where | Exists now |
|---|---|---|
| Credentials of external services (API keys, OAuth tokens) | The vault, encrypted on the SD card ([ADR-0004](../adr/0004-persistence-and-secrets.md)) | No. The vault is not implemented until [ADR-0006](../adr/0006-authentication-and-pairing.md) is accepted (AGENTS.md rule 14) |
| Wi-Fi password | NetworkManager, through a privileged helper ([ADR-0007](../adr/0007-onboarding-wifi.md)) | No. ADR-0007 is Pending |
| Control of the device: dashboards, settings, commands | The JSON store in `dataDir` and the HTTP API | Yes |
| The browser session of the administrator | The editor, served by the server | Yes, with no authentication (ADR-0006 is Pending) |
| The display hardware | The coordinator and the display adapter (180 s minimum between refreshes, sleep after each refresh) | Yes for the file profile. The HAT (E) adapter exists (card 3.2, [ADR-0021](../adr/0021-hat-e-through-the-official-python-driver.md)): a Python helper with the official driver, started as a child process. Since card 3.4 (2026-12-06, [PROPOSED]), the server uses it with `profile: "hat-e"`, through the coordinator only; the panel check CLI of card 3.2 also uses it on the Pi, never at the same time (the SPI lock) |
| Availability of the device on the LAN | The server on the Raspberry Pi 2 | Yes |

Personal data: the device stores no personal data now, except the location of a `weather.current` query (a latitude and a longitude that the user gives, card 2.9). The device sends that location to the weather service (boundary 2). A future Gmail provider ([ADR-0014](../adr/0014-oauth-google-gmail.md), Pending) would read email metadata.

## Trust boundaries

```mermaid
flowchart LR
  subgraph LAN
    B[Browser of the administrator<br/>editor + other web sites]
    A[Other devices on the LAN]
  end
  subgraph Pi[Raspberry Pi 2]
    S[Server process<br/>API, coordinator, scheduler,<br/>widgets and providers]
    D[(dataDir on the SD card)]
    H[Display HAT]
  end
  X[External services]
  R[npm registry and GitHub]
  B -- HTTP API, SSE --> S
  A -- HTTP --> S
  S -- provider http, HTTPS --> X
  S --- D
  S -- SPI --> H
  R -- dependencies and PRs --> S
```

The boundaries:

1. **LAN to server**: each request to the API comes from the network. The server does not trust the browser (INV-020).
2. **Server to external services**: each response of a service is input that the server validates (INV-020). The first real service is Coinbase Exchange (card 2.8, [ADR-0019](../adr/0019-price-provider-coinbase.md)): the provider requests only `api.exchange.coinbase.com`, with no credential, and validates the candles before it uses them. The second real service is Open-Meteo (card 2.9, [ADR-0022](../adr/0022-weather-provider-open-meteo.md), **Proposed**): the provider requests only `api.open-meteo.com`, with no credential, and validates the forecast before it uses it. The request URL contains the latitude and the longitude of the `weather.current` query, so the location that the user gives (for example the home) goes to Open-Meteo in each request. The server logs only the host and the path of a provider request, not its query (`apps/server/src/http/client.ts`), so the location does not go into the logs. The location is in the dashboard bindings in `dataDir`, as all other queries. The third real service is alternative.me ([ADR-0025](../adr/0025-watchlist-fear-greed-and-text-layout-check.md), **Proposed**): the provider requests only `api.alternative.me`, with no credential and no data of the user in the request, validates the index before it uses it, and never copies an error text of the service into a `SlotError`. The fourth real service is Yahoo Finance ([ADR-0027](../adr/0027-calendar-markets-rain-and-smaller-clock.md), **Proposed**): the provider requests only `query1.finance.yahoo.com`, with no credential and no data of the user in the request (only the ticker), validates the chart before it uses it, refuses a price in a different currency than the query, and never copies an error text of the service into a `SlotError`. The endpoint is not documented, so its shape can change without notice: a response of a different shape gives `schema`, never data. The Open-Meteo request now also asks for hourly precipitation; it sends the same location as before and nothing more. The news providers ([ADR-0028](../adr/0028-news-headlines.md), **Proposed**) request `news.google.com`, `public.api.bsky.app` and the feed hosts of the outlets that their manifest lists, with no credential. The query of the user (region, topic, outlets and keywords) goes to these services; the keywords can tell what the user is interested in. The feeds are untrusted XML: `parseFeed` in `packages/sdk/src/provider/feed.ts` reads them with string search, expands no DTD and no external entity, reads a fixed number of items, and makes each text plain text. The headlines are text, never markup, and the capability schema limits their length.
3. **Plugin code inside the server**: widgets and providers run in the same process as the future vault. A provider is trusted code after a merge ([ADR-0011](../adr/0011-widgets-and-providers-as-plugins.md), "Honest security limits").
4. **Server to SD card**: the store and the future keyring are files on the same SD card.
5. **Supply chain**: dependencies from npm and code from PRs become part of the server.

## Attackers and controls

The RFP names four attackers: an attacker on the LAN, a thief of the SD card, a compromised external service and a person with physical access. The review adds two: a malicious web site in the browser of the administrator, and a malicious plugin author or dependency.

### A1: attacker on the LAN

A device on the same network sends requests to the API, reads the traffic or floods the server.

| Control | Decision | Code |
|---|---|---|
| The server listens only on the LAN, never on the internet. In development it listens on `127.0.0.1` | Confirmed (RFP §13) | In code: `bindHost` in `apps/server/src/config/server-config.ts`. The router and the firewall of the user are outside the project |
| Administrator authentication, session and pairing | **PENDING** ([ADR-0006](../adr/0006-authentication-and-pairing.md)) | Not started. The auth hook in `apps/server/src/api/app.ts` lets all requests through (`TODO(ADR-0006)`) |
| TLS on the LAN | **PENDING** (ADR-0006, RFP §18.11) | Not started. The API is plain HTTP |
| Destructive commands (`device.reboot`, `connection.delete`, `network.wifi.set`) rejected with 403 | Confirmed (INV-017, AGENTS.md rule 14) | In code: `destructiveCommandTypes` in `apps/server/src/api/app.ts` |
| Rate limit: 60 requests per minute for each IP address, on monotonic time | Proposed (ADR-0018) | In code: `apps/server/src/api/rate-limit.ts` |
| Request body limit 256 KB, JSON only, no prototype poisoning | Confirmed (RFP §13: request limits); values Proposed (ADR-0018) | In code: `API_BODY_LIMIT` and the parser in `apps/server/src/api/app.ts` |
| Validation of each request body with Zod | Confirmed (INV-020) | In code: the routes of `apps/server/src/api/` |
| No secret in a read response, an error body or an SSE event | Confirmed (INV-003, AGENTS.md rule 9) | In code: error bodies have a fixed text; SSE sends only types and ids (`apps/server/src/api/sse.ts`) |

**Residual risk (high, accepted until ADR-0006):** each device on the LAN can read and change the dashboards and send the non-destructive commands (next dashboard, refresh). The 180 s minimum of the coordinator protects the display from a flood of refresh requests. Do not connect the device to a network that you do not trust.

### A2: malicious web site in the browser of the administrator

A web site that the administrator opens sends requests to the device through the browser (CSRF), or uses DNS rebinding to make the browser treat the device as the same origin.

| Control | Decision | Code |
|---|---|---|
| `Host` must be in `allowedHosts` (DNS rebinding) | Proposed (restriction of the Pending ADR-0006, architecture §7) | In code: `hostAllowed` in `apps/server/src/api/request-guards.ts` |
| `Origin`, when present, must be on an allowed host | Proposed (restriction of the Pending ADR-0006, architecture §7) | In code: `originAllowed` in `apps/server/src/api/request-guards.ts` |
| A mutation needs `Content-Type: application/json` (a plain HTML form cannot send it) | Proposed (restriction of the Pending ADR-0006, architecture §7) | In code: `contentTypeAllowed` in `apps/server/src/api/request-guards.ts` |
| Closed CORS: no CORS headers | Confirmed (RFP §13: restrictive CORS) | In code: no CORS plugin in `apps/server/src/api/app.ts` |
| Strict Content Security Policy (CSP) of the editor: `default-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'` | Confirmed base (ADR-0011); added directives Proposed (ADR-0018) | In code: `EDITOR_CSP` in `apps/server/src/api/editor-files.ts`. The development CSP of Vite is wider: `apps/editor/dev-csp.ts` |
| `X-Content-Type-Options: nosniff` and `Cache-Control: no-store` on each response | Proposed (ADR-0018) | In code: `onSend` hook in `apps/server/src/api/app.ts` |
| A widget SVG asset is served with `default-src 'none'; style-src 'unsafe-inline'; sandbox` (no script and no load; inline styles are allowed) | Proposed (ADR-0018) | In code: `apps/server/src/api/app.ts` |

**Residual risk:** an attacker who controls a name in `allowedHosts` (for example a hostile DNS on the LAN) passes the `Host` check. A CSRF token is one of the options of ADR-0006, which is **PENDING**: today no token exists.

### A3: theft of the SD card

A person takes the SD card and reads it on a different computer.

| Control | Decision | Code |
|---|---|---|
| Credentials encrypted at rest with AES-256-GCM, a keyring `{ version → key }` in a separate file, AAD with the connection id, the field and the key version | Confirmed (INV-013); design Proposed ([ADR-0004](../adr/0004-persistence-and-secrets.md)) | Planned. No vault until ADR-0006 |
| The master key is not in the same record as the secrets | Confirmed (INV-013) | Planned |
| Keyring owned by the service user, mode `0400` | Proposed (ADR-0004) | Planned |
| No secret in a dashboard export | Confirmed (INV-014) | Planned (no export now) |
| Policy for backup and key recovery | **PENDING** (RFP §18.15) | Not started |

**Residual risk (accepted in ADR-0004):** the key is on the same SD card as the secrets. A thief of the SD card, or a person with root on the Pi, can decrypt all secrets. The encryption protects only a copy of the store without the keyring. Today the SD card has no credential, only dashboards and settings, which a thief can read.

### A4: compromised external service

A service that a provider requests sends wrong data, very large responses, redirects to internal addresses, or text that tries to run as markup.

| Control | Decision | Code |
|---|---|---|
| A provider requests only HTTPS URLs on the default port to the `hosts` of its manifest, with no user name or password in the URL | Confirmed (ADR-0011, RFP §13 SSRF) | In code: `apps/server/src/http/client.ts`, `apps/server/src/http/http-client.ts`. The test-only option `http` of `createServer` (card 2.17, ADR-0018 row "Transport seam of the offline tests", Proposed) replaces this client in tests; the configuration and the environment cannot set it, `main.ts` does not set it, and the `server` options of `runServer` leave it out |
| Each resolved address is checked: no private, loopback, link-local or unique-local address; the socket connects to the checked address | Confirmed (ADR-0011) | In code: `apps/server/src/http/address-policy.ts` |
| Up to 3 redirects, each to the same host; a body of up to 2 MB; a total deadline | Confirmed (ADR-0011); values Proposed (ADR-0018) | In code: `HTTP_MAX_REDIRECTS`, `HTTP_MAX_RESPONSE_BYTES` in `apps/server/src/http/client.ts` |
| The data of each response is validated against the capability schema; an error has a fixed text of the SDK, never the text of the service | Confirmed (INV-020, ADR-0011) | In code: `runProvider` in `packages/sdk/src/provider/` |
| Images: the format and the size come from the first bytes, not from `Content-Type`; limits on bytes and pixels | Confirmed (ADR-0011, Decision 4: size limits); values Proposed (ADR-0018) | In code: `apps/server/src/images/` |
| Text from a service is always text, never markup; the renderer accepts only an allowlist of elements | Confirmed (ADR-0011) | In code: `allowedElements` in `packages/renderer/src/checks.ts`; the lint rule `magicdashboard/widget-asset-src` |
| Quota for each provider and connection (token bucket) | Confirmed (ADR-0011, Phase 2); values Proposed (ADR-0018, card 2.7) | In code: `createQuotaGates` in `apps/server/src/quota/quota-gates.ts` (a minute window in memory, a UTC month count in the store file quota-counters.json, saved before each request), the `QuotaGate` port of `packages/sdk/src/provider/quota.ts`, and the `quota` warnings of the scheduler |
| A `Retry-After` of a service (untrusted input) cannot stop a provider for long | Proposed (ADR-0018, card 2.7) | In code: the SDK waits at most 60 s (`PROVIDER_RETRY_AFTER_CAP_MS`) before a retry; a gate block and the wait of a key are at most 24 h (`QUOTA_MAX_BLOCK_MS`, `SCHEDULER_MAX_RETRY_AFTER_MS`) |

**Residual risk:** a compromised service can show false data on the display (for example a wrong price). The device cannot detect it.

### A5: physical access to the device

A person can touch the device, its buttons, its SD card and its GPIO pins.

| Control | Decision | Code |
|---|---|---|
| The buttons only start explicit actions; destructive actions need confirmation and recovery | Confirmed (INV-017, INV-018) | Planned. The buttons are optional and the reset semantics are **PENDING** ([ADR-0008](../adr/0008-buttons-and-reset.md)) |
| Factory reset deletes the keyring (cryptographic erasure) | Proposed (ADR-0004); policy **PENDING** (RFP §18.12) | Not started |
| The service runs as a user without privileges, with access to SPI and GPIO through groups | Proposed (architecture §7) | Planned (card 1.41) |
| The HAT (E) helper (card 3.2) is a fixed Python script in the release folder. Node starts it with `spawn`, `shell: false`, a fixed interpreter path, fixed arguments (`-I -B`) and the fixed environment `PATH=/usr/bin:/bin`: no request data and no server variable go to it; only the 192,000 frame bytes go through standard input. **Changed (2026-12-06, card 3.4 [PROPOSED]):** with the profile `hat-e`, the interpreter path comes from the server config (`python`, default `/usr/bin/python3`, absolute path only, `MAGICDASHBOARD_PYTHON`): the config file and the environment of the service decide which program runs with the SPI and GPIO rights of the service user. They belong to root (`/etc/magicdashboard/config.json`, the systemd unit); the API cannot change them. The mode `check` runs at each start-up and imports nothing | Confirmed (AGENTS.md rule 10, [ADR-0021](../adr/0021-hat-e-through-the-official-python-driver.md)); details Proposed (ADR-0018, row "HAT (E) helper") | In code: `packages/display/src/adapters/hat-e/`, `packages/display/python/hat_e_helper.py` |
| The systemd watchdog ping (card 2.2) runs the fixed program `/usr/bin/systemd-notify WATCHDOG=1` with `execFile` (no shell), with only `NOTIFY_SOCKET` in its environment. The unit has `NotifyAccess=all`, so systemd accepts notifications from each process of the unit (also the Python helper), not only from the main process: a process of the unit can ping the watchdog or send other states (`STATUS=`, `MAINPID=`). Only the server code and the fixed helper run in the unit. Systemd limits the unit: `MemoryMax=512M`, a restart after a crash, a kill or a watchdog timeout | Proposed (ADR-0018, rows "systemd watchdog" and "systemd restart and limits") | `apps/server/src/system/systemd-watchdog.ts`, `infra/systemd/magicdashboard.service` (card 2.2) |
| Known deviation from rule 10: the unchanged official `epdconfig.py` runs the fixed shell command `cat /proc/cpuinfo \| grep Raspberry` at import, to find the board. It has no input from the project | Accepted with ADR-0021 (keep the official file unchanged) | Vendored: `packages/display/python/waveshare_epd/epdconfig.py` (sha256 in `PROVENANCE.md`, checked by `pnpm artifact:armv7:check`) |

**Residual risk (accepted):** the HAT (E) helper and the vendored driver files are in the release folder: a person or a process that can write there can change what runs with the SPI and GPIO rights of the service user. The release folder belongs to root (card 1.41). A person with physical access owns the device. They can take the SD card (see A3) or connect a keyboard and a screen.

### A6: malicious or careless plugin author

A widget or a provider from a PR tries to read secrets, request a different host, run code in the editor, or change the image of each refresh.

| Control | Decision | Code |
|---|---|---|
| A widget is a pure function: ESLint blocks the network, Node APIs, `Date`, `Intl`, `crypto`, `dangerouslySetInnerHTML`, dynamic `import()`, and image addresses that do not come from `assets` | Confirmed (ADR-0011) | In code: `eslint.config.js`, `tools/eslint/plugin.js`, `tools/eslint/boundaries.js` |
| The renderer accepts only allowed elements and attributes; Satori never downloads an image | Confirmed (ADR-0011) | In code: `packages/renderer/src/checks.ts` |
| A provider uses only the `http` that it receives; ESLint blocks `fetch` and other network globals | Confirmed (ADR-0011) | In code: `eslint.config.js` |
| The SDK adds the credential; the provider never reads the vault | Confirmed (ADR-0011) | In code: `apps/server/src/http/`. No vault yet |
| `pnpm record` redacts the credential in each encoding and writes nothing if a copy stays | Proposed (ADR-0018) | In code: `apps/server/scripts/record.ts` |
| Review by the maintainer of providers, capabilities, plugin snapshots and dependencies | Confirmed (ADR-0011) | In code: `.github/CODEOWNERS`. **It enforces nothing without branch protection**, which is not set (owner decision pending) |
| Plugin check: a PR that removes a plugin or increases a version without a migration fails | Confirmed (ADR-0011); base Proposed (ADR-0018) | In code: `packages/plugin-testing/src/registry-check.ts`. It cannot stop a PR that also removes the snapshot entry |
| Isolation of providers in a different process, without access to the vault | Future ADR (ADR-0011) | Not started |

**Residual risk (accepted in ADR-0011):** ESLint is not a security boundary. A merged provider runs in the server process: it can read files that the service user can read (also the future keyring), patch globals, or send data to its hosts. The only control is the review of the maintainer. A widget runs in the editor too: a widget that passes the review and the lint but finds a gap in the renderer allowlist can run code in the session of the administrator, and the CSP limits what that code can reach.

### A7: supply chain

A dependency, a build tool or a CI step is malicious or compromised.

| Control | Decision | Code |
|---|---|---|
| Exact versions (`saveExact`) and a frozen lockfile | Confirmed ([ADR-0001](../adr/0001-monorepo-turborepo.md)) | In code: `pnpm-workspace.yaml`, `pnpm-lock.yaml` |
| Install scripts blocked: `allowBuilds: {}`; an entry needs a review by the maintainer | Confirmed (ADR-0001) | In code: `pnpm-workspace.yaml` |
| The Pi never compiles: it installs an artifact built in CI | Proposed ([ADR-0013](../adr/0013-release-and-updates.md)) | Planned (cards 1.39, 1.41) |
| CI with `pull_request` (never `pull_request_target`), no secrets for forks, actions pinned by SHA | Proposed (review D8) | Not started: card 1.2 (CI) is skipped by the owner |
| gitleaks on `recordings/` | Confirmed (ADR-0011) | Not started: no CI |
| Renovate with review | Proposed (architecture §7) | Not started |

**Residual risk:** without CI, each check runs only on the computer of the maintainer. A compromised dependency in the lockfile runs with the rights of the developer during the tests and with the rights of the service on the Pi.

## Rules for each change

These rules come from the invariants and from AGENTS.md. A PR that breaks one is not merged:

- No secret in the frontend, in a read response, in a log, in an event, in a URL or in an export (INV-003, INV-014, AGENTS.md rule 9).
- Credentials encrypted at rest, with the key in a different file (INV-013).
- No generic shell: a system operation (Wi-Fi, reboot) goes through a helper with fixed commands (AGENTS.md rule 10, RFP §13). No such helper exists now: [ADR-0007](../adr/0007-onboarding-wifi.md) is Pending.
- Validate each input from the browser and from a provider with a schema and limits (INV-020).
- Do not implement the vault, the connections or the destructive commands until ADR-0006 is accepted (AGENTS.md rule 14).
- Use `clock.monotonicNow()` for limits and timers, never the wall clock (AGENTS.md rule 13). The Pi has no hardware clock.

## Pending decisions with a security effect

These items are **PENDING**. This document does not decide them:

| Item | Where |
|---|---|
| Administrator authentication, session, pairing and CSRF token | [ADR-0006](../adr/0006-authentication-and-pairing.md), RFP §18.10 |
| TLS on the LAN, or HTTP | ADR-0006, RFP §18.11 |
| Wi-Fi onboarding and the privileged helper | [ADR-0007](../adr/0007-onboarding-wifi.md), RFP §18.3 and §18.16 |
| Factory reset, reboot and Wi-Fi recovery policy | [ADR-0008](../adr/0008-buttons-and-reset.md), RFP §18.12 |
| Backup and key recovery policy | [ADR-0004](../adr/0004-persistence-and-secrets.md), RFP §18.15 |
| Google OAuth for Gmail | [ADR-0014](../adr/0014-oauth-google-gmail.md) |
| CI (card 1.2) and branch protection of `master` | Owner decision ([plan](../plan.md)) |
| Isolation of providers in a different process | Future ADR (ADR-0011) |

## When to update this document

Update this document in the same PR when a change adds an asset (for example the vault), opens a new boundary (for example a new network listener), changes a control of the tables, or when the owner decides a pending item.
