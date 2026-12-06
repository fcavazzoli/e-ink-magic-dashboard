# Architecture review: design patterns and scalability

- **Date:** 2026-12-04
- **Request from tano:** evaluate the full proposed architecture again. Check if it uses the best patterns for the problem and if it scales. Do this after you read the [refactoring.guru catalog](https://refactoring.guru/design-patterns/catalog) (22 patterns).
- **Base:** [RFP](rfp.md), [architecture](architecture.md), [ADR-0011](adr/0011-widgets-and-providers-as-plugins.md).
- **Note:** this document records the reasoning of the review. The final names and contracts are in architecture.md and in the ADRs. The [review by 10 reviewers](review-2026-12-04.md) adjusted some items later (for example, what the MVP postpones).

## 1. What problem we solve

Without the details, the system does four things:

1. **It collects data** from many external sources. Each source has its own API, auth, quota and failures.
2. **It composes the data** into a static 800×480 image, from dashboards that the user designs.
3. **It shows the image** on a slow and delicate display (12 to 25 s for each refresh, depending on the source; measured on our panel: about 30.3 s with the driver default, [ADR-0009](adr/0009-e6-format-hat-e.md#measured-on-the-panel); ≥180 s between refreshes; sleep is mandatory), or on an LCD.
4. **It reacts** to events: new data, editor changes, buttons, timers, network.

tano also marked one quality as a priority: **other devs must be able to add widgets and providers with small PRs, without knowledge of the rest of the system.**

### Where it must scale

This system does not have a user load: it is a device with one administrator. Other dimensions are important.

| Dimension | What grows | What breaks if the design is bad |
|---|---|---|
| Catalog | Number of widgets and providers | N widgets × M providers = N·M integrations; PRs that touch shared code |
| Data domains | Data types (price, weather, calendar, transport…) | Contracts that break each other |
| Instances | Widgets per dashboard, dashboards per device | CPU and RAM of the Pi 2 during render; quotas of external APIs |
| Outputs | LCD, HAT (E), other future displays, Pi Zero | Invalid combinations (e-paper palette on the LCD, LCD cooldown on the e-paper) |
| Contributors | People who do not know the code | Resilience, auth and security implemented again, and incorrectly, in each provider |
| Actions | Buttons, API, timers that start operations | Logic duplicated between a button and an endpoint; dangerous operations without control |

## 2. Verdict on the proposal up to now

**What is correct and stays:**

- Ports and adapters. The domain does not know the hardware (INV-004).
- Capabilities as the contract between widgets and providers (ADR-0011). This is the core of the design and it is a **Bridge**: see §3.
- Widgets as pure functions (`({ data, config, size, theme, assets, ctx }) → JSX`): no network and no secrets.
- A single coordinator owns the display (INV-015).

**What was missing or had a bad solution (the changes in §4):**

1. The resilience of providers (timeout, retries, rate limit, cache) was "in the scheduler", without a defined form. Each contributor was going to implement it again or ignore it.
2. Each provider was responsible for the auth (API key, OAuth2 with token refresh). OAuth that third parties write by hand is exactly what we do not want to review in a PR.
3. Nothing made sure that the display adapter, palette, dithering and cooldown were **compatible combinations**.
4. The full dashboard was rendered at one time. One broken widget broke the full frame, and new data made it necessary to render all of it again on the Pi 2.
5. Polling was "per widget". With many widgets, it uses quota and CPU, also when the display refreshes only every 15 minutes.
6. Buttons, the API and timers called functions directly. The button assignment is **[PENDING]** in the RFP, so it must be configurable.
7. The `providers` package mixed metadata (that the editor needs) with server code (that must not go to the browser).

## 3. The 22 patterns, one at a time

Legend: ✅ used · ➕ added with this review · ⚪ only in a light form · ❌ not used, with the reason.

In TypeScript, you can implement many classic patterns with functions and object literals instead of class hierarchies. It is the same idea with less code. The project rules ask for this.

### Creational

| Pattern | Verdict | Where and why |
|---|---|---|
| **Factory Method** | ⚪ | `defineWidget()`, `defineProvider()`, `defineCapability()` are factories: the SDK makes the full object (with validation and metadata) from the minimum that the author writes. A class hierarchy is not necessary. |
| **Abstract Factory** | ➕ | **`DisplayProfile`**: each output (file, LCD, HAT E) makes a **compatible family**: color pipeline (palette, quantization, dithering, encoding), refresh policy (cooldown 0 s vs 180 s, maintenance 24 h) and default theme, plus the adapter for it (only the coordinator has the adapter; the editor and the preview also use the pure parts, [ADR-0012](adr/0012-display-profile.md)). Before this change, these parts were in three packages and nothing prevented an incorrect mix. This pattern solves exactly this problem. |
| **Builder** | ⚪ | Only in tests (builders for dashboards and fixtures). In production, Zod schemas and defaults make the objects. A Builder adds classes that are not necessary. |
| **Prototype** | ⚪ | "Duplicate dashboard" (RFP §8.2) and widget **presets** (for example `price` with the presets BTC/USD and ETH/USD): the code clones an immutable document with `structuredClone` and makes new ids. A `clone()` interface is not necessary. |
| **Singleton** | ❌ | The server **composition root** guarantees a single coordinator (INV-015): `main.ts` makes one instance and injects it. A global Singleton makes tests more difficult, so we do not use it. An OS-level lock makes sure that only one process uses the SPI bus. |

### Structural

| Pattern | Verdict | Where and why |
|---|---|---|
| **Adapter** | ✅ | Each **provider** is an Adapter: it translates the API of Coinbase Exchange ([ADR-0019](adr/0019-price-provider-coinbase.md)), OpenWeather and other services to a capability. The **display adapters** also translate a `Frame` to the format of the device. |
| **Bridge** | ✅ (made explicit) | This is the central pattern of the plugin system. There are two independent dimensions: **what the screen shows** (widget) and **where the data comes from** (provider). Without Bridge there are N·M classes (`PrecioCoinGecko`, `PrecioCMC`…). The capability is the "implementation" interface that connects them: N + M parts instead of N·M. The same reasoning keeps **dashboard** and **display** separate: N dashboards × K displays without combinations. |
| **Composite** | ⚪ | Inside a widget, the JSX components already make a tree. The SDK gives primitives (`Card`, `Stat`, `Delta`, `Sparkline`, `Icon`) to compose consistent widgets that are easy to read on e-paper. At the dashboard level, the layout stays flat (x, y, w, h), as the RFP requires. If groups become necessary later, add a container widget without a change to the model. The **final frame** is a composition of "tiles", one for each widget (see Flyweight/Proxy). |
| **Decorator** | ➕ | **Provider resilience as layers in a stack** around `fetch`: `timeout → retry with backoff and jitter → rate limit → circuit breaker → cache → log without secrets`. The provider author writes only the success path. The SDK wraps it. You can test each layer alone, and the order is defined in one location. This was item 1 of §2. |
| **Facade** | ✅ | The **SDK** is a facade for contributors: `defineWidget`/`defineProvider` hide the scheduler, the vault, the renderer and the cache. For the editor, the HTTP API is the facade of the server. Known risk: the SDK can become a "god object". To prevent this, the SDK has small entry points (`sdk/widget`, `sdk/provider`, `sdk/manifest`). The test kit is a separate package, `packages/plugin-testing`, so that there is no cycle with the renderer ([ADR-0015](adr/0015-types-package-and-dependencies.md)). |
| **Flyweight** | ⚪ | The Pi 2 has 1 GB. The system shares the intrinsic state: fonts load one time, images (logos) are decoded and cached by hash, and **one snapshot for each `(provider, capability, query, connection)`** is shared by all the widgets that use it (RFP §6.3). The full machinery of the pattern is not necessary, only caches with a content key. |
| **Proxy** | ➕ | 1) The `http` client that each provider gets is a **protection proxy**: it allows only the declared `hosts` (anti-SSRF), injects credentials and redacts logs. The provider never uses the global `fetch`. 2) **Render cache per widget**: a proxy in front of the renderer returns the rendered tile if `hash(widget, version, config, data, size, theme)` did not change (postponed until the benchmark). |

### Behavioral

| Pattern | Verdict | Where and why |
|---|---|---|
| **Chain of Responsibility** | ⚪ | The HTTP middlewares (auth, CSRF, rate limit, validation) are already a chain in the web framework. We do not invent our own. |
| **Command** | ➕ | **Device actions as commands**: `dashboard.next`, `dashboard.prev`, `display.refresh`, `device.showStatus`, `device.reboot`. A button (if there is one), an endpoint or a system task **emits a command**. They do not call functions. The internal timers of the coordinator do not emit commands: they are part of its state machine ([ADR-0005](adr/0005-refresh-coordinator.md)). Thus the button assignment (pending in the RFP) is configuration, each command goes into the `AuditEvent`, and destructive commands (INV-017) require confirmation in one location. |
| **Iterator** | ❌ | To move through dashboards in order (circular next/previous) is index arithmetic. An Iterator adds complexity without a benefit. |
| **Mediator** | ✅ (limited) | The **refresh coordinator** is a Mediator between the poller, the editor, the buttons, the timers, the renderer and the display: none of them talk directly. Known risk: it can become a god object. For this reason, it only **decides when** to refresh. The renderer decides what to render, and the `DisplayProfile` decides how to show it. |
| **Memento** | ➕ | 1) **Wi-Fi change with rollback** (RFP §10.3): the system saves the previous profile before the change and restores it if the change fails. 2) **Last valid snapshot** of each data item (INV-006). 3) **Undo/redo in the editor**: a history of immutable dashboard documents. This is simpler than undo with Commands. |
| **Observer** | ➕ | **Typed event bus in the server**: `snapshot.updated`, `dashboard.changed`, `dashboard.activated`, `command.issued`, `network.changed`. The poller publishes and does not know who listens. The coordinator, the history and the event channel of the editor (SSE) subscribe. This decouples the modules, and you can test it when you publish events. |
| **State** | ⚪ | The coordinator has a state machine (RFP §9.3). The pattern page warns that it is too much for a small number of stable states. We implement it as a **discriminated union + transition table** (a pure function `transition(state, ctx, input, nowMono) → { state, ctx, effects }`, [ADR-0005](adr/0005-refresh-coordinator.md)). The compiler checks it exhaustively, and you can test it without hardware. We do not use one class for each state. |
| **Strategy** | ✅ | Interchangeable algorithms: **dithering** (none, Floyd–Steinberg, ordered), **render engine** (Satori+resvg, Chromium), **provider auth** (`apiKey`, `bearer`, `oauth2`). With first-class functions, it is sufficient to pass the function. Auth as an SDK Strategy solves item 2 of §2: OAuth is implemented **one time**, with token refresh and revocation. |
| **Template Method** | ✅ (by composition) | The SDK defines the skeleton of a fetch: validate the query → apply the auth → call the provider → **validate the response against the capability schema** → map the errors → save the snapshot. The provider only completes the step "call and normalize". It cannot skip the validation. We do this with functions, not with inheritance. |
| **Visitor** | ❌ | The operations on a dashboard (export without secrets, migrate, collect the necessary data) go through a flat list with an exhaustive `switch` on discriminated unions. Visitor is useful for a tree with many node types. That is not the case here. |

## 4. Specific changes to the architecture

| # | Change | Pattern | Solves |
|---|---|---|---|
| C1 | Resilience layers in the SDK around each provider | Decorator | Contributors do not implement timeout, retries or rate limit again |
| C2 | `http` client with a host allowlist, credential injection and redaction | Proxy | SSRF, secrets in logs, review of third-party PRs |
| C3 | Auth as SDK strategies: `apiKey`, `bearer`, `oauth2` | Strategy | Correct OAuth one time for GitHub, Gmail and the next services |
| C4 | `DisplayProfile` that makes the adapter + color pipeline + refresh policy + theme | Abstract Factory | Invalid combinations; to add a new display, you add a profile |
| C5 | Render per widget in tiles, with a cache by hash and error isolation | Proxy + composition | A broken widget shows an error tile and does not break the frame; the Pi 2 renders again only what changed |
| C6 | Typed event bus in the server | Observer | Poller, editor, coordinator and history are decoupled |
| C7 | Actions as commands; buttons → commands through configuration | Command | Pending button assignment, audit, confirmation of destructive commands |
| C8 | Polling **on demand**: keys shared between widgets, interval from the provider quota and from the freshness that the widget requests (formula corrected in [architecture §6](architecture.md#6-main-flows)), inactive dashboards at a low rate. `fetchBatch` postponed | Flyweight (shared snapshot) | API quotas and CPU when the number of widgets grows |
| C9 | Each provider exports a **manifest** without server code (id, name, schemas, sizes) and a separate **runtime** (`render` or `fetch`). The editor imports only provider manifests | Facade | Server code and network libraries do not go to the browser |
| C10 | Coordinator state machine as a pure transition table | State (light) | Exhaustive refresh tests without hardware or waits |
| C11 | Wi-Fi with rollback and undo history as immutable snapshots | Memento | RFP §10.3 and §8.2 without reverse logic for each operation |
| C12 | No Singletons: composition root + OS-level SPI lock | — | Testability and INV-015 |

### The flow with the changes

```mermaid
flowchart LR
  subgraph Plugins["Plugins (folders)"]
    W[Widgets<br/>pure JSX]
    P[Providers<br/>Adapter]
  end
  subgraph SDK
    D[Layers: timeout, retry,<br/>rate limit, cache<br/>Decorator]
    H[http with allowlist<br/>Proxy]
    A[Auth: apiKey / oauth2<br/>Strategy]
  end
  subgraph Server
    S[On-demand scheduler]
    Snap[(Shared snapshots<br/>Flyweight)]
    Bus{{Event bus<br/>Observer}}
    Cmd[Commands<br/>Command]
    C[Coordinator<br/>Mediator + state table]
    R[Render per tile + cache<br/>Proxy]
    DP[DisplayProfile<br/>Abstract Factory]
  end
  P --> D --> H --> Ext[External APIs]
  A --> H
  S --> P
  D --> Snap -->|snapshot.updated| Bus
  Btn[Buttons / API / system] --> Cmd --> Bus
  Bus --> C --> R --> DP --> Out{{File / LCD / HAT E}}
  W --> R
  Snap --> R
```

## 5. Does it scale?

| Dimension | With this architecture |
|---|---|
| Catalog | A new widget or provider is a folder. N widgets + M providers, without N·M (Bridge). Resilience, auth and security come from the SDK. |
| Data domains | A new capability is a file in `capabilities`. Its changes must only add. It is the only item that requires a review by the maintainer. |
| Instances | Shared snapshots, on-demand polling and render per tile with a cache: the cost grows with **what changes**, not with the number of widgets. The Pi 2 benchmark sets the real limit (ADR-0003). |
| Outputs | A new display is a new `DisplayProfile`. Dashboards and widgets do not change (RFP §15.2.10). |
| Contributors | The SDK makes it impossible to skip validation, the allowlist and secret redaction. The review of a third-party PR is about the render and the normalization. |
| Actions | A new action is a new command. Any trigger (button, API, system task) can use it without duplicated logic. The internal timers of the coordinator (coalescing, cooldown, backoff, maintenance) do not emit commands: they are part of its state machine ([ADR-0005](adr/0005-refresh-coordinator.md)). |

**What does not scale, and we accept it:**

- All plugins compile inside the server. This is correct for tens of plugins. For hundreds, lazy loading becomes necessary. The contract does not change.
- A single Node process on the Pi. This is sufficient for a single-user device. If the render blocks the API, move the render to a worker (ADR-0003) without a change to the contracts.
- To install plugins without a PR is out of scope (ADR-0011, Decision 1).

## 6. What we avoid on purpose

The project rules ask for the safest and simplest way. For this reason:

- There are no class hierarchies for patterns that are functions in TypeScript (Strategy, Template Method, Factory Method).
- There is no Visitor, Iterator or Singleton: the problem does not need them.
- State is a transition table, not one class for each state.
- The Composite at the dashboard level (nested groups) waits until it is necessary.

## 7. Status

tano approved this review on 2026-12-04 with the 12 changes. Where each change is:

| Changes | Document |
|---|---|
| Overview | [architecture.md](architecture.md) |
| C1, C2, C3, C8, C9 (plugin SDK) | [ADR-0011](adr/0011-widgets-and-providers-as-plugins.md), Decision 4 |
| C4, C5 (DisplayProfile, render per tile) | [ADR-0012](adr/0012-display-profile.md), [ADR-0003](adr/0003-render-engine-and-process.md) |
| C6, C7, C10 (bus, commands, state table) | [ADR-0005](adr/0005-refresh-coordinator.md) |
| C12 (no Singletons, SPI lock) | [architecture.md §7](architecture.md#7-security) |
| C7 (buttons → commands) | [ADR-0008](adr/0008-buttons-and-reset.md) |
| C11 (Memento) | [ADR-0007](adr/0007-onboarding-wifi.md) (Wi-Fi), architecture.md §6 (undo in the editor) |
| Implementation order | [plan.md](plan.md) |
| Rules for agents | [AGENTS.md](../AGENTS.md) |
