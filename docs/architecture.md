# Architecture

> Source of truth for the product: [`docs/rfp.md`](rfp.md). This document changes the RFP into a concrete architecture for the repo.
> Why we chose each pattern: [`docs/design-patterns.md`](design-patterns.md). Individual decisions: [`docs/adr/`](adr/README.md).
> Items that the RFP did not confirm have the mark **[PROPOSED]** or **[PENDING]** and a link to their ADR.
> The rules that the implementation MUST obey are the invariants `INV-001..INV-020` of [RFP §4](rfp.md#4-invariants-rules-that-the-implementation-must-obey).

## 1. What is confirmed

| Topic | Decision | Source |
|---|---|---|
| Administration | Only from a web browser on a different computer; no native app and no mandatory touch | RFP §1, §20 |
| Backend | Node.js, source of truth for configuration, credentials, polling and display | RFP §3.1, §20 |
| Editor | React in the browser; a client of the backend, never handles persisted secrets | RFP §3.1, §8 |
| Initial hardware | Raspberry Pi 2 B (1 GB), USB Wi-Fi, existing 7" LCD. **Changed (2026-12-06):** no LCD in the MVP | RFP §2.1 |
| MVP display | Waveshare 7.3" e-Paper HAT (E) on the Pi 2; the HDMI LCD MVP is dropped | tano, 2026-12-06 → [ADR-0020](adr/0020-e-ink-hat-e-is-the-mvp-display.md) |
| Final display | Waveshare 7.3" e-Paper HAT (E), 800×480, Spectra 6, SPI, full refresh of 12–25 s by source; measured on our panel: about 30.3 s with the driver default, about 15.3 s in "FAST" ([ADR-0009](adr/0009-e6-format-hat-e.md#measured-on-the-panel)), ≥180 s between refreshes, sleep after each refresh | RFP §2.2, [ADR-0009](adr/0009-e6-format-hat-e.md) |
| Monorepo | Turborepo for apps and packages | Project rule → [ADR-0001](adr/0001-monorepo-turborepo.md) |
| Node on the Pi 2 | Node 22 LTS (the only one with ARMv7 binaries), exit before its EOL 2027-04-30 | tano, 2026-12-04 → [ADR-0010](adr/0010-os-platform-and-node.md) |
| Operating system | Raspberry Pi OS Trixie (armhf) | tano, 2026-12-04 → [ADR-0010](adr/0010-os-platform-and-node.md) |
| Shared packages | Types in `@magicdashboard/types`; npm scope `@magicdashboard` | tano, 2026-12-04 → [ADR-0015](adr/0015-types-package-and-dependencies.md) |
| Physical buttons | Optional: all that a button does, the editor or the API can also do | tano, 2026-12-04 → [ADR-0008](adr/0008-buttons-and-reset.md) |
| Extensibility | Widgets and providers as plugins that other devs add by PR, one folder each | tano, 2026-12-04 → [ADR-0011](adr/0011-widgets-and-providers-as-plugins.md) |
| Patterns | The 12 changes from the pattern review | tano, 2026-12-04 → [design-patterns.md](design-patterns.md) |
| Corrections | All corrections from the review by 10 reviewers, with the MVP in a new order | tano, 2026-12-04 → [review-2026-12-04.md](review-2026-12-04.md) |

## 2. The concepts

| Concept | What it is | Pattern |
|---|---|---|
| **Capability** | A named data contract (`market.quote`): query schema and data schema. The only thing that widgets and providers share. | Bridge |
| **Provider** | Translates an external API into one or more capabilities. Receives credentials and a restricted `http` client. | Adapter |
| **Widget** | Pure function `({ data, config, size, theme, assets, ctx }) → JSX`. No network, no secrets, no state, no `Date`. | — |
| **Dashboard** | A versioned document with widgets at positions on an 800×480 canvas and, for each data slot, the provider that fills it. | — |
| **DisplayProfile** | A compatible family for a display: adapter, color pipeline, refresh policy and theme. | Abstract Factory |
| **Command** | A device action (`dashboard.next`, `display.refresh`, `device.reboot`…) that a button (if present), the API or the system emits. | Command |
| **Event** | A fact that occurred (`snapshot.updated`, `dashboard.changed`…), published on the server bus. | Observer |

## 3. Component view

```mermaid
flowchart LR
  subgraph Browser["Browser (different computer on the LAN)"]
    Editor[apps/editor<br/>React + widgets in DOM]
  end

  subgraph Pi["Raspberry Pi — apps/server (one Node process)"]
    API[HTTP API]
    Repo[(JSON files)]
    Vault[Secrets vault]
    Sched[On-demand scheduler]
    subgraph SDK["Provider runtime (SDK)"]
      Layers[Retries, timeout<br/>and quota]
      Http[http with allowlist]
      Auth[Auth: apiKey, bearer, oauth2]
    end
    Snap[(Shared snapshots<br/>+ image cache)]
    Bus{{Event bus}}
    Cmd[Command dispatcher]
    Coord[Refresh coordinator<br/>state table]
    Render[Render per tile]
    Profile[Active DisplayProfile]
    Helper[Privileged helper<br/>Wi-Fi / reboot]
  end

  Editor <-->|HTTP + SSE, no secrets| API
  API --> Repo
  API --> Vault
  API -->|commands| Cmd
  Buttons[GPIO buttons<br/>optional] -->|commands| Cmd
  Sched --> Layers --> Http --> Ext[External APIs]
  Auth --> Http
  Vault --> Auth
  Layers --> Snap
  Snap -->|snapshot.updated| Bus
  Cmd -->|refresh.requested,<br/>dashboard.activated| Bus
  API -->|dashboard.changed| Bus
  Bus --> Coord
  Bus -->|SSE: types and ids| API
  Coord --> Render --> Profile --> Out{{PNG file / LCD / HAT E}}
  Sys[System provider<br/>device.info] --> Snap
  Cmd -->|Reboot, Wi-Fi| Helper
```

Key points:

- **One Node 22 process** at the start. If the benchmark on the Pi 2 shows that the render blocks the API, the render moves to a worker with no change to the contracts ([ADR-0003](adr/0003-render-engine-and-process.md)).
- **Modules do not call each other to send notices: they publish events.** The scheduler does not know the coordinator. The editor gets changes through SSE with a subscription to the same bus.
- **No external trigger executes actions directly: it emits a command.** Buttons, API and system tasks share the same logic, the same audit and the same confirmation of destructive operations. The internal timers of the coordinator (cooldown, coalescing, maintenance) are not external triggers: they are part of its state machine ([ADR-0005](adr/0005-refresh-coordinator.md)).
- **The buttons are optional.** If no buttons are configured, the composition root uses a `ButtonInput` that does nothing ([ADR-0008](adr/0008-buttons-and-reset.md)).
- **Only the coordinator has the display adapter** (INV-007, INV-015). Any module can read the pure parts of the `DisplayProfile` (palette, `toPalette`, theme, policy). The editor and the preview use them and do not touch the display. The coordinator decides *when*; the renderer decides *what* to draw, and the profile decides *how* to present it ([ADR-0012](adr/0012-display-profile.md)).
- **The browser does not control Linux** (RFP §3.3). Wi-Fi and reboot go through a helper with fixed commands.

## 4. Repo structure

```text
apps/
  server/            # API, persistence, vault, scheduler, bus, commands, coordinator, image cache, composition root
  editor/            # React (Vite): dashboards, canvas, forms from schemas (plugin playground postponed)
packages/
  types/             # @magicdashboard/types: pure types and small schemas that all packages use (ADR-0015)
  fonts/             # Subset OFL fonts and their metadata; no runtime code, usable in the browser (ADR-0016)
  capabilities/      # Contracts: market.quote, device.info, weather.current, ...
  sdk/               # For plugin authors. Entries: sdk/widget, sdk/provider, sdk/manifest (no runtime)
  plugin-testing/    # Test kit for widgets and providers, golden images (depends on sdk, renderer and display)
  widgets/           # src/<id>/ one folder per widget; src/index.ts is the registry
  providers/         # src/<id>/ one folder per provider; exports "." (runtime, server) and "./manifest" (browser)
  core/              # Dashboard validation, command dispatcher, coordinator (pure function), internal ports
  renderer/          # JSX → tile (Satori + rasterizer, ADR-0003), frame composition
  display/           # "." pure: profiles, palettes, toPalette, themes, diffBounds. "./adapters": file, fb0, SPI, gpio (server only)
turbo/generators/    # turbo gen widget | provider | capability
tools/gen/           # [PROPOSED] pnpm gen widget | provider | capability, while turbo gen is blocked (ADR-0018, row "Plugin generators")
infra/
  systemd/           # Service units
  scripts/           # Installation, update (ADR-0013), diagnostics, hardware demos
docs/
```

npm scope: `@magicdashboard` (tano, 2026-12-04). Details and alternatives: [ADR-0011](adr/0011-widgets-and-providers-as-plugins.md) and [ADR-0015](adr/0015-types-package-and-dependencies.md). Supersedes [ADR-0002](adr/0002-package-structure.md).

### Permitted dependencies

Source: [ADR-0015](adr/0015-types-package-and-dependencies.md). The graph has no cycles.

| Package / folder | Can depend on |
|---|---|
| `types` | `zod` |
| `fonts` | nothing (files and metadata) |
| `capabilities` | `zod`, `types` |
| `sdk` | `zod`, `types`, `capabilities`. The three entries re-export `z`. Only `sdk/provider` (server only): npm `cockatiel` (the backoff of the retries, card 2.7) **[PROPOSED]** ([ADR-0018](adr/0018-phase-1-implementation-defaults.md)) |
| `widgets/src/<id>/` | `sdk/widget` (re-exports `z`), `capabilities`, `types`, its own files. **Never** other widgets, Node APIs, network, `Date` or `dangerouslySetInnerHTML`. |
| `providers/src/<id>/manifest.ts` | `sdk/manifest`, `capabilities`, `types`. **Never** network code. |
| `providers/src/<id>/` (runtime) | `sdk/provider`, `sdk/manifest`, `capabilities`, `types`, its own files. **Never** global `fetch`: only the `http` that it receives. |
| `core` | `types`, `capabilities`, `sdk/widget` (only types, such as `WidgetRegistry`, and the pure function `toSlotState` through the bare specifier **[PROPOSED]**, [ADR-0018](adr/0018-phase-1-implementation-defaults.md)). No npm package or Node API. |
| `*.test.ts` in `core` | the same as `core` + `display` (`.`, development dependency: the coordinator tests use the HAT E refresh policy) **[PROPOSED]**, [ADR-0018](adr/0018-phase-1-implementation-defaults.md). Never `display/adapters` |
| `renderer` | `types`, `fonts`, `sdk/widget`; npm and Node: `satori`, `@resvg/resvg-js`, `fast-png`, `node:fs/promises`, `node:module` **[PROPOSED]** ([ADR-0018](adr/0018-phase-1-implementation-defaults.md)) |
| `display` (`.`) | `types`; npm: `fast-png` (the PNG `encode` of the file profile) **[PROPOSED]** ([ADR-0018](adr/0018-phase-1-implementation-defaults.md)). No Node API: it also runs in the browser |
| `display/adapters` | `types`, `display`; Node: `node:fs/promises`, `node:path` (the file adapter) **[PROPOSED]** ([ADR-0018](adr/0018-phase-1-implementation-defaults.md)). Server only |
| `plugin-testing` | `types`, `capabilities`, `sdk`, `renderer`, `display` (`.`), `fonts` |
| `*.test.ts` in `widgets/src/<id>/` and `providers/src/<id>/` | the same as its folder + `plugin-testing` (development dependency) |
| `*.test.ts` in `widgets/src/` (registry), `providers/src/` (registry) and `apps/server` | the same as its folder + `plugin-testing` (development dependency): the plugin check, the provider kit and the golden comparison (card 1.35) **[PROPOSED]** ([ADR-0018](adr/0018-phase-1-implementation-defaults.md), row "Lint: who can import the kit") |
| `server` | all `packages/*` except `plugin-testing` (its tests: see above) |
| `editor` | `types`, `capabilities`, `sdk/widget`, `fonts`, `widgets`, `providers/manifest` (never the provider runtime), `display` (`.`, only the pure entry) |

`core` makes the `SlotState` of each widget (`snapshotKey` + `toSlotState`) and gives them to the renderer. The renderer does not know snapshots or capabilities. `core` and `renderer` do not import the registries (`WidgetRegistry`, list of providers). The composition root of the server (or the editor) makes them and **injects** them.

ESLint enforces the "never" rules (`eslint-plugin-boundaries`, `no-restricted-imports` for `fs`/`node:*`/network libraries, `no-restricted-globals` for `fetch`/`process`/`Date`). It is an aid for the review, **not a security boundary**: see §7.

## 5. Core contracts

Single source of the shared types: `packages/types` ([ADR-0015](adr/0015-types-package-and-dependencies.md)). The plugin contract (`defineCapability`, `defineWidget`, `slot`, `defineProvider`) is in [ADR-0011](adr/0011-widgets-and-providers-as-plugins.md). The display contract (`DisplayProfile`, `DisplayAdapter`, `diffBounds`) is in [ADR-0012](adr/0012-display-profile.md). The state machine of the coordinator is in [ADR-0005](adr/0005-refresh-coordinator.md).

This block compiles with `tsc --strict --exactOptionalPropertyTypes` and Zod 4 (verified 2026-12-04). If you change it, compile it again.

```ts
// packages/types — @magicdashboard/types (depends only on zod)
import { z } from 'zod';

type Brand<T, B extends string> = T & { readonly __brand: B };
export type DashboardId = Brand<string, 'DashboardId'>;
export type WidgetInstanceId = Brand<string, 'WidgetInstanceId'>;
export type ConnectionId = Brand<string, 'ConnectionId'>;
export type ProviderId = Brand<string, 'ProviderId'>;
export type CapabilityId = Brand<string, 'CapabilityId'>;
export type SnapshotKey = Brand<string, 'SnapshotKey'>; // capabilities.snapshotKey() makes it
export type FontId = Brand<string, 'FontId'>;

// Geometry and frames
export type Rgb = readonly [r: number, g: number, b: number];
export type Rect = { x: number; y: number; w: number; h: number };
export type PaletteEntry = { index: number; nominalRgb: Rgb; measuredRgb: Rgb };
export type Frame = { kind: 'rgb'; width: 800; height: 480; pixels: Uint8Array }; // rgb888, 3 bytes per pixel
export type IndexedFrame = {
  kind: 'indexed'; width: 800; height: 480;
  indices: Uint8Array;                    // one palette index per pixel
  palette: readonly PaletteEntry[];
};
export type Tile = Rect & { zIndex: number; instanceId: WidgetInstanceId; rgba: Uint8Array };

// Theme: semantic tokens; each DisplayProfile maps them to its colors
export const themeTokens = ['fg', 'bg', 'muted', 'positive', 'negative', 'accent', 'warning'] as const;
export type ThemeToken = (typeof themeTokens)[number];
export type Theme = {
  colors: Record<ThemeToken, `#${string}`>;
  fonts: { body: FontId; display: FontId };
};

// Render context: the only time source of a widget
export type Ctx = {
  now: Date | null;   // rounded to the minute; null = unsynced clock (no age calculation)
  locale: string;     // BCP 47, for example 'es-AR'
  timeZone: string;   // IANA, for example 'America/Argentina/Buenos_Aires'
};

// Images that come in the data of a capability
export const imageRefSchema = z.object({
  url: z.url({ protocol: /^https$/, normalize: true }), // stores new URL(url).href; a URL with a username or a password is rejected
  w: z.number().int().positive().optional(),
  h: z.number().int().positive().optional(),
});
export type ImageRef = z.infer<typeof imageRefSchema>;

// State of a slot as the widget receives it
export type SlotErrorCode = 'auth' | 'rate_limited' | 'timeout' | 'network' | 'schema' | 'upstream' | 'not_supported' | 'no_recent_data' | 'unknown';
export type SlotError = { code: SlotErrorCode; message: string };
export type SlotState<T> =
  | { status: 'unbound' }                                                        // no provider assigned
  | { status: 'loading' }                                                        // never fetched
  | { status: 'ok'; value: T; observedAt: string }                               // ISO, wall-clock time
  | { status: 'stale'; value: T; observedAt: string; lastError?: SlotError }     // expired, or the last request failed
  | { status: 'error'; error: SlotError };                                       // failed and there is no previous value

// Persisted snapshot (one per SnapshotKey, shared between widgets)
export type Snapshot = {
  key: SnapshotKey;
  providerId: ProviderId;     // also decides which hosts the image cache can use
  capabilityId: CapabilityId;
  value: {
    data: unknown;            // validated against the capability schema on read
    dataHash: string;
    observedAt: string;       // ISO: the time of the data, as the provider tells it
    fetchedAt: string;        // ISO: last successful request, also if the data did not change
  } | null;                   // null = there was never a successful request
  lastAttemptAt: string | null; // ISO of the last request, successful or not
  lastError: SlotError | null;  // error of the last request; null if it was successful
  seq: number;                // a late response never overwrites a newer one
};
// value null + lastError null → loading; value null + lastError → error; value + lastError → stale

// Dashboard model (schemaVersion 1). core adds the validations that need the widget registry.
const id = <B extends string>() => z.string().min(1).max(64) as unknown as z.ZodType<Brand<string, B>, string>; // input: string
export const bindingSchema = z.object({
  providerId: id<'ProviderId'>(),
  connectionId: id<'ConnectionId'>().optional(),
  query: z.record(z.string(), z.unknown()),
});
export type Binding = z.infer<typeof bindingSchema>;

export const widgetInstanceSchema = z.object({
  instanceId: id<'WidgetInstanceId'>(),
  widgetType: z.string().min(1),           // plugin id, for example 'price'
  widgetVersion: z.number().int().positive(),
  layout: z.object({
    x: z.number().int().min(0), y: z.number().int().min(0),
    w: z.number().int().positive(), h: z.number().int().positive(),
    zIndex: z.number().int().min(0).max(999),
  }),
  config: z.record(z.string(), z.unknown()),
  bindings: z.record(z.string(), z.union([bindingSchema, z.array(bindingSchema), z.null()])), // null = unbound
});
export type WidgetInstance = z.infer<typeof widgetInstanceSchema>;

export const dashboardSchema = z.object({
  schemaVersion: z.literal(1),
  id: id<'DashboardId'>(),
  name: z.string().min(1).max(80),
  canvas: z.object({ width: z.literal(800), height: z.literal(480), background: z.enum(themeTokens) }),
  widgets: z.array(widgetInstanceSchema).max(50), // instanceId is unique in a dashboard (superRefine, the error names the repeated one)
  updatedAt: z.iso.datetime(), // ISO 8601 in UTC; the server sets it with Clock.wallNow()
});
export type Dashboard = z.infer<typeof dashboardSchema>;

// Time
export interface Clock {
  monotonicNow(): number;        // ms from the SYSTEM boot (/proc/uptime at start-up + CLOCK_MONOTONIC of the process); never jumps; assumes the host does not suspend (ADR-0018)
  wallNow(): Date;               // observedAt, badges, ctx.now
  isWallTimeSynced(): boolean;
  bootId(): string;              // /proc/sys/kernel/random/boot_id
}

// Display: types that core (coordinator) and display (profiles and adapters) share
export type DisplayCapabilities =
  | { partial: false }
  | { partial: { alignX: number; alignW: number; maxWindows: 1 } }; // future (ADR-0017)
export type RefreshPolicy = {
  minIntervalMs: number;          // between full refreshes
  maintenanceEveryMs?: number;    // forced refresh if this time passes with no refresh
  maxPartialsBeforeFull: number;  // 0 = full refresh only
  minPartialIntervalMs?: number;  // future
};
export type PresentRequest = { mode: 'full'; bytes: Uint8Array };
// future, additive: | { mode: 'partial'; region: Rect; bytes: Uint8Array }

// Commands (buttons, API and the system emit them; each one has a single handler)
export type Command =
  | { type: 'dashboard.next' } | { type: 'dashboard.prev' }
  | { type: 'dashboard.activate'; id: DashboardId }
  | { type: 'display.refresh' }
  | { type: 'device.showStatus' }
  | { type: 'device.reboot'; confirmed: boolean }
  | { type: 'connection.delete'; id: ConnectionId; confirmed: boolean }
  | { type: 'network.wifi.set'; ssid: string; psk: string; confirmed: boolean };
export type RedactedCommand =
  | Exclude<Command, { type: 'network.wifi.set' }>
  | { type: 'network.wifi.set'; ssid: string; psk?: never; confirmed: boolean }; // no psk; `psk?: never` also rejects a full Command
export type CommandSource = 'button' | 'api' | 'system';

// Domain events (server bus)
export type DomainEvent =
  | { type: 'snapshot.updated'; key: SnapshotKey }   // the data hash changed, or it went from stale back to fresh
  | { type: 'snapshot.stale'; key: SnapshotKey }
  | { type: 'dashboard.changed'; id: DashboardId }
  | { type: 'dashboard.deleted'; id: DashboardId }
  | { type: 'dashboard.activated'; id: DashboardId }
  | { type: 'connection.changed'; id: ConnectionId; change: 'created' | 'updated' | 'deleted' }
  | { type: 'command.issued'; command: RedactedCommand; source: CommandSource }
  | { type: 'refresh.requested'; force: boolean }     // the display.refresh handler publishes it
  | { type: 'refresh.scheduled'; at: string | null }  // wall-clock ISO; null if the clock is not synced
  | { type: 'refresh.completed'; frameHash: string }
  | { type: 'refresh.failed'; reason: string }
  | { type: 'network.changed'; online: boolean }
  | { type: 'time.synced' };
```

### `SlotState` rules

- A slot is **mandatory** unless it is declared as `slot(cap, { optional: true })`. If a mandatory slot is `unbound`, `loading` or `error`, the SDK draws the applicable standard tile **and does not call `render`**. The widget receives only `ok` and `stale` in its mandatory slots.
- `error` means **no value**. If a request fails and there is a previous value, the slot becomes `stale` with `lastError`: the widget continues to show the data with its age indicator.
- The system calculates `stale` **at render time**, per slot: `ctx.now − fetchedAt > freshness.maxAgeMs` of the widget. Two widgets with the same key and a different `maxAgeMs` can see the same snapshot as `ok` and as `stale`.
- The frame must not change at each refresh. Thus `stale` shows with a fixed indicator or an absolute time, never "N min ago" ([ADR-0011](adr/0011-widgets-and-providers-as-plugins.md)).

### Unsynced clock

The only source is the `TimeSync` port (time sync card). `Clock.isWallTimeSynced()` reads it. On the PC, before that card, the development `TimeSync` always says "synced".

The Pi 2 has no RTC. Until `time.synced`:

- `ctx.now` is `null`: the widgets do not show times or ages, and the SDK adds a fixed "time not synced" indicator.
- No slot becomes `stale` because of time (it is not possible to measure it). The slots with a value show as `ok` with the global indicator.
- There is no polling and no OAuth. Render and refresh operate: thus a boot while offline shows the last dashboard (INV-006, INV-012).

### Other rules

- `confirmed` is `boolean` because it comes through HTTP or from a button: the dispatcher rejects `false` in the destructive commands (INV-017). This is validation at the edge, not a thing that the compiler can guarantee.
- `command.issued` contains the **redacted** command (no `psk`).
- The command dispatcher is the edge for commands: it parses its input with `commandSchema` of `packages/types` and gives a result code, never an exception (`unknown`, `invalid`, `unconfirmed`, `failed`). The dispatcher is in `core`, the handlers are in the server **[PROPOSED]** ([ADR-0018](adr/0018-phase-1-implementation-defaults.md), row "Command dispatcher").
- `display.refresh` has its handler: it publishes `refresh.requested { force: true }`. The coordinator listens to `refresh.requested`, never to `command.issued` (that event is only for audit).
- Validation occurs only at the edges (HTTP, provider responses, DB reads). The types come from the Zod schemas, and inside the system we trust the compiler.
- The dashboard model of this block **supersedes** the draft of [RFP §5](rfp.md#5-domain-model-proposed). `core` adds the validations that need the widget registry: known `widgetType`, size within `size.min`/`size.max`, box within the canvas, bindings that match the slots.
- The order of the dashboards for `dashboard.next`/`prev`, the active dashboard, `locale` and `timeZone` are in `DeviceSettings`, not in each `Dashboard`. The defaults are `locale` `es-AR` and the system time zone **[PROPOSED]**.

## 6. Main flows

### Get data (on-demand polling)

1. The scheduler collects the slots of the dashboards and groups them by `SnapshotKey = (provider, capability, normalized query, connection)`. Two widgets with the same data share a snapshot.
2. **Interval of each key** = `max(minInterval by provider quota, min(freshness.maxAgeMs of its widgets) − margin)`. The margin covers cooldown + refresh + timeout. If the quota does not let the system meet the requested freshness, the editor shows a warning.
3. **Keys of the active dashboard** use the normal rate. Keys of inactive dashboards use a low rate (or none, configurable). When a dashboard becomes active, the scheduler requests its expired keys immediately, during the cooldown.
4. **Quota** per `(provider, connection)` with a token bucket and a persisted monthly counter ([ADR-0011](adr/0011-widgets-and-providers-as-plugins.md), Decision 4).
5. Only one request in flight per key. A sequence number prevents a late response from overwriting a newer snapshot.
6. The SDK executes the skeleton: auth → retries with timeout → `http` with allowlist → validation against the schema → error mapping.
7. Each successful request updates `fetchedAt` (in memory; since card 1.14 the snapshot file is written only when the data hash or the error code changes, [ADR-0018](adr/0018-phase-1-implementation-defaults.md) **[PROPOSED]**). The system writes the full data again **only if its hash changed**. It publishes `snapshot.updated` if the hash changed **or** if the snapshot goes from stale back to fresh. If the request fails, the system keeps the last valid value and saves `lastError`. A timer publishes `snapshot.stale` when the age is more than the smallest `maxAgeMs` of the widgets that use the key. The `stale` state of each slot is calculated at render time (§5).
8. If the data contains an `imageRef`, the server downloads the image with the `http` of the provider that supplied it (its `hosts`, same rules). It makes the image smaller to the maximum tile size and caches it by hash (LRU with a limit). At render time, `assets.resolve` returns a data URI that is already loaded: Satori never downloads anything.

**Start-up:** the system does not request keys that have a snapshot that is still fresh. It spreads the other requests with jitter. The first data refresh waits for a short window, so that the cooldown is not used for old data.

**Clock:** the Pi 2 has no hardware clock. Until `time.synced` (NTP, `time-sync.target`), the "unsynced clock" mode of §5 applies. Cooldown, backoff and maintenance use `monotonicNow()`, which counts from the system boot: `/proc/uptime` at start-up, then the monotonic clock of the process. `/proc/uptime` counts the time of a suspend and the process clock does not, thus this is correct only on a host that does not suspend (the Pi, [ADR-0018](adr/0018-phase-1-implementation-defaults.md)). Start-up rule of the coordinator: if the last persisted refresh has the same boot id, the cooldown continues from that point. If the boot id changed, the first refresh waits until `monotonicNow() ≥ minIntervalMs` ([ADR-0005](adr/0005-refresh-coordinator.md)). Thus a restart loop does not refresh the panel more than one time every 180 s.

**Network:** a monitor publishes `network.changed`. When the system is offline, the scheduler pauses (it does not use retries). When the network comes back, it requests the expired keys with jitter, within the quota.

### Refresh the display

1. The coordinator listens to `snapshot.updated` and `snapshot.stale` **of keys of the active dashboard**, `dashboard.changed` and `dashboard.deleted` (if it is the active one), `dashboard.activated` and `refresh.requested`. It **coalesces** them into a single pending request.
2. It obeys `refreshPolicy.minIntervalMs` (180 s on HAT E), counted from the **end** of the last `present()`. It never starts a refresh while another one is in progress. It publishes `refresh.scheduled` with the wall-clock time (ISO), so that the editor shows "refresh at HH:MM".
3. **It renders at the time of the refresh**, not at the time of the request, with the snapshots of that time.
4. The renderer draws **one RGBA tile per widget**, with the size of its box, with `ctx = { now rounded to the minute or null, locale, timeZone }`. If a widget throws an error, its tile is an error tile and the other tiles continue. The renderer composes the tiles on the background color of the dashboard (a theme token) by `zIndex` (tie broken by `instanceId`) into an 800×480 `Frame`. The tile cache by hash is **postponed** until the benchmark shows a need for it ([ADR-0003](adr/0003-render-engine-and-process.md)).
5. `profile.toPalette(frame)` makes the final frame (RGB or palette indices). If its hash (sha256) is equal to the hash of the last valid presented frame, there is no refresh (except for a manual request or the maintenance every 24 h). Today the system always presents the full frame. The executor keeps the last frame, so that `diffBounds` can give the window for the future partial refresh ([ADR-0017](adr/0017-prepare-partial-refresh.md)).
6. `profile.encode(...)` → `adapter.present({ mode: 'full', bytes })` → `adapter.sleep()` on all exit paths (INV-008). Dithering occurs only one time, on the composed frame.
7. Coordinator states: discriminated union + `transition(state, ctx, input, nowMono) → { state, ctx, effects }` ([ADR-0005](adr/0005-refresh-coordinator.md)).

### Commands

API, buttons (if present) or system tasks → dispatcher → validates `confirmed` on destructive commands → executes the **handler** of the command → publishes `command.issued` (redacted) for audit. For example, the handler of `dashboard.next` persists the active dashboard and publishes `dashboard.activated`. The coordinator only reacts to that event.

### Editing

Editor → `PUT /api/dashboards/:id` → validation → JSON store (`schemaVersion`) → `dashboard.changed`. The editor draws the widgets in the DOM with the same JSX (Satori CSS reset and the same fonts from `packages/fonts`). The server makes the exact preview and the quantized preview (`POST /api/dashboards/:id/preview?profile=hat-e`). This endpoint uses only the pure part of the profile and never touches the display. Undo/redo is a history of immutable documents in the editor.

Endpoints that the editor needs in Phase 1, in addition to the CRUD: `GET /api/display/state` (coordinator state and next refresh, in wall-clock time), `GET /api/data/:instanceId` (`SlotState` of each slot), `GET /api/dashboards/:id/data` (the same data for all the instances of one dashboard in one request, for the editor; card 1.33) **[PROPOSED]**, `POST /api/commands` (only non-destructive commands until [ADR-0006](adr/0006-authentication-and-pairing.md)) `GET /api/providers` (manifests and mocks) and `GET /api/assets/:hash` (images from the cache and files from the `assets/` of the widgets, same origin, for the CSP). The editor forms validate with an rjsf validator that wraps the Zod schema (`safeParse`), with no `new Function`, so that the strict CSP stays intact **[PROPOSED]**.

### Offline boot

The coordinator renders the last active dashboard with the cached snapshots and images. If the clock is also not synced, the mode of §5 applies: data with its value and a fixed indicator, with no ages (INV-006, INV-012).

### First boot

If there are no dashboards, the server makes a **welcome dashboard** with the administration IP or hostname (scenario RFP §15.2.1).

**System screens:** the welcome screen, "time not synced" and the device status are **system widgets** (`welcome`, `device-status`). The capability `device.info` supplies their data (hostname, IPs, administration URL, version, network status and clock status). An internal provider with no external network fills it. `device.showStatus` activates a temporary system dashboard and then goes back to the previous one. The default is to show the URL as text **[PROPOSED]**. How it shows during the Wi-Fi onboarding depends on [ADR-0007](adr/0007-onboarding-wifi.md).

## 7. Security

Full threat model: `docs/security/threat-model.md` (Phase 1 card, before the API is exposed on the LAN).

- **Secrets** encrypted with AES-256-GCM (`node:crypto`), keyring `{version → key}`, AAD with `connectionId`, field and `keyVersion` ([ADR-0004](adr/0004-persistence-and-secrets.md)). The key is on the same SD card: it protects a copy of the DB alone, **not** against theft of the SD card or a compromised root.
- **Providers:** they run in the same process as the vault. **A merged provider is trusted code.** The allowlist and the auth of the SDK give protection against errors, not against malice. Controls: CODEOWNERS, mandatory review of `providers/**`, `capabilities/**` and the lockfile, CI with no secrets for forks ([ADR-0011](adr/0011-widgets-and-providers-as-plugins.md)).
- **Widgets in the editor:** lint + an allowlist of elements/attributes in the renderer + **strict CSP** + external text always as text. Satori does not download images: `assets` gives it data URIs that the server already loaded.
- **Provider `http`:** HTTPS, only declared `hosts`, validates redirects again, blocks private/loopback/link-local IPs after DNS resolution, size limits, redacts credentials.
- **API while [ADR-0006](adr/0006-authentication-and-pairing.md) is pending:** validate `Host` and `Origin`, only `application/json` on mutations, closed CORS, request size limit, rate limit. In development, listen on localhost. SSE sends only event types and ids, never data. **Do not implement the vault, the connections or the destructive commands until ADR-0006 is accepted.**
- **Logs:** the HTTP logger redacts bodies of `/connections` and `/network/wifi`. Serialized errors contain no secrets. journald has a size limit.
- **Wi-Fi and reboot:** privileged helper with fixed commands ([ADR-0007](adr/0007-onboarding-wifi.md)).
- **Service** runs as a user with no privileges; access to SPI/GPIO is through groups.
- **Supply chain:** exact versions, frozen lockfile, pnpm `allowBuilds` (install scripts are blocked except the listed ones), Renovate with review, CI actions pinned by SHA, gitleaks.
- No Singletons: the composition root of the server makes and injects the instances. A file lock gives SPI exclusion between processes. The GPIO lines have a single owner per process (libgpiod v2).

## 8. Hardware and operation

- Reserved pins and pins to avoid: single list in [`docs/hardware/pinout.md`](hardware/pinout.md) (INV-009).
- Displays: `DisplayProfile` ([ADR-0012](adr/0012-display-profile.md)); E6 format ([ADR-0009](adr/0009-e6-format-hat-e.md)); LCD through `/dev/fb0` (not in the MVP since 2026-12-06, [ADR-0020](adr/0020-e-ink-hat-e-is-the-mvp-display.md)).
- Raspberry Pi OS Trixie and Node 22 on the Pi 2 ([ADR-0010](adr/0010-os-platform-and-node.md)), with limits on `--max-old-space-size` and systemd `MemoryMax`; zram instead of swap on the SD card.
- **Releases and updates:** armv7 artifact built in CI (native modules compile in a QEMU `arm32v7` container with Trixie), installation with symlink, backup before migration, automatic rollback ([ADR-0013](adr/0013-release-and-updates.md)).
- **SD card:** the store is JSON files in `dataDir` (owner decision, 2026-12-05, card 1.14; [ADR-0004](adr/0004-persistence-and-secrets.md) note); atomic writes with `fsync` of file and directory; snapshot file write only if the durable part changed (the data hash or the code of `lastError`; `observedAt`, `fetchedAt`, `lastAttemptAt` and `seq` stay in memory until the next write) **[PROPOSED]**; periodic pruning of `RefreshHistory` and `AuditEvent`; image cache with LRU; journald with a limit.
- **systemd:** `Restart=on-failure`, `WatchdogSec` (the server sends a ping), orderly shutdown that puts the panel to sleep.
- **Observability (RFP §14):** `/api/health` with separate status for server, network, providers and display; metrics for render, refresh, SPI/BUSY failures, RAM/CPU, last update per slot and auth errors; logs with job id and render id.

## 9. Testing

Test observable behavior, not coverage (project rule).

- **Widget kit** (`packages/plugin-testing`): full and minimal examples of each capability, stale/error/unbound states, missing glyphs, colors outside the theme, migrations, golden images with tolerance made in the pinned container (card 1.35: there is no CI yet; [ADR-0018](adr/0018-phase-1-implementation-defaults.md), rows "Golden images" to "No CI for the kit").
- **Provider kit**: recorded and redacted responses; valid data per capability; normalized 401/429/timeout; no host outside `hosts`.
- **Scheduler**: two widgets with the same key → one fetch; with a `maxAgeMs` of 15 min and a large quota, the data is never older than 15 min; with a small quota, the interval becomes longer and the system emits a warning.
- **Coordinator**: the transition function with inputs; with a fake clock and the HAT E policy, the cases of [ADR-0005](adr/0005-refresh-coordinator.md) (coalescing, cooldown of 180 s from the end of `present()`, `sleep()` on all paths, never two `present()` at the same time, a wall-clock jump does not make the cooldown shorter, start-up rule).
- **Render**: a widget that throws an error makes an error tile, and the rest of the frame is equal to the golden image.
- **Vault and API**: the secret does not show in clear text in the DB, in responses, in logs or in events.
- **Hardware** (manual per release, with 180 s between refreshes): SPI, BUSY timeout, sleep/re-init; buttons with no pin conflict, only if buttons are installed.

No tautological tests (a test that checks that a mock returns what you configured, or that a constant has its value).

## 10. Decision index

See [`docs/adr/README.md`](adr/README.md).
