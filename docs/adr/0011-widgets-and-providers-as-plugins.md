# ADR-0011 — Widgets and providers as plugins

- **Status:** Accepted (tano, 2026-12-04). Supersedes [ADR-0002](0002-package-structure.md). Includes the corrections from the [review by 10 reviewers](../review-2026-12-04.md). Proposed: generation of editor forms (`z.toJSONSchema` + rjsf)
- **Date:** 2026-12-04
- **Related:** RFP §5, §7, §8.4, §9.2; INV-003, INV-004, INV-006, INV-010, INV-014, INV-019, INV-020; [ADR-0003](0003-render-engine-and-process.md), [ADR-0015](0015-types-package-and-dependencies.md), [ADR-0016](0016-fonts-and-themes.md); [pattern review](../design-patterns.md)

> **Note (2026-12-06): the first price provider is Coinbase Exchange, not CoinGecko.** tano (the owner) decided that the first provider of `market.quote` is the Coinbase Exchange public market data API, with no API key ([ADR-0019](0019-price-provider-coinbase.md)). The CoinGecko examples in this ADR (the diagram, the folder tree, the capability example and the provider sample) stay as a record: they show the plugin contract, not the choice of provider. The example `icon` of `market.quote` in the code is now `https://example.com/btc.png` (a URL that implies no provider), so it is different from the capability sample below.

## Context

tano requested (2026-12-04) these items:

1. It must be **very easy to develop a new widget**.
2. A widget can use **more than one provider**. Example: a price widget shows the symbol, the price, the change for each period and an image (logo). CoinGecko, CoinMarketCap or a different provider supplies the data.
3. **Other developers** can design their own widgets and send them through a **PR to this repo**.

## Requirements

| # | Requirement | Why |
|---|---|---|
| R1 | A new widget is **one folder**. No other package changes, except one registry line that is generated automatically. | Ease of use and small PRs |
| R2 | A new provider is **one folder**. | Same as R1 |
| R3 | Widget and provider do not know each other: they connect through a shared **data contract**. | One widget, many providers (INV-010) |
| R4 | The same widget code shows in the editor and on the display. | The contributor sees the result |
| R5 | A widget does not use the network or read secrets, and its output cannot run code in the editor. | Review of third-party PRs with less risk (INV-003) |
| R6 | Development and tests work without a Pi, without a backend and without API keys. | Ease of use |
| R7 | It runs on a Pi 2 (32-bit ARM, 1 GB). | INV-016 |

## The three concepts

```mermaid
flowchart LR
  P1[Provider CoinGecko] -- provides --> C[(Capability<br/>market.quote)]
  P2[Provider CoinMarketCap] -- provides --> C
  P3[Automatic mock] -- provides --> C
  C -- consumes --> W1[Price widget]
  C -- consumes --> W2[Multi-asset ticker widget]
```

- **Capability**: a named data contract (`market.quote`). It defines the schema of the **query**, the schema of the **data**, the **semantics** of each field and canonical **examples**.
- **Provider**: talks to an external service and returns data for one or more capabilities. It draws nothing.
- **Widget**: receives normalized data and returns a view. It does not use the network, does not see credentials and does not know which provider supplied the data.

---

## Decision 1: packaging — one `widgets` package and one `providers` package, one folder for each plugin

This is the proposal of tano. Alternatives that we evaluated:

| Alternative | Result |
|---|---|
| **A.** One workspace package for each plugin | Rejected: a `package.json`/`tsconfig` for each widget is unnecessary work, because a widget depends only on the SDK and the capabilities. It stays as an option for a plugin with heavy dependencies. |
| **B.** One `widgets` package and one `providers` package, one folder for each plugin | **Selected.** |
| **C.** Plugins installed at runtime without a PR | Out of scope: unreviewed third-party code in the process that has the secrets, with a sandbox and signatures that are too heavy for a Pi 2. Plugins use `defineWidget`/`defineProvider` and do not depend on the server. Thus we can reconsider this option without a rewrite of the plugins. |
| **D.** Declarative widgets (JSON) | Not as the base. It can exist as **one more widget** ("template"). |

```text
packages/types/                   # @magicdashboard/types: SlotState, Theme, Ctx, ImageRef, Frame... (ADR-0015)
packages/fonts/                   # @magicdashboard/fonts: OFL font subsets, SVG emoji and their metadata (ADR-0016)
packages/sdk/                     # @magicdashboard/sdk: entry points sdk/widget, sdk/provider, sdk/manifest (no runtime)
packages/plugin-testing/          # @magicdashboard/plugin-testing: test kit and golden images
packages/widgets/                 # @magicdashboard/widgets
  package.json
  src/index.ts                    # registry, in alphabetical order (the generator edits it)
  src/price/
    index.tsx                     # defineWidget(...)
    fixtures.ts                   # optional: the widget's own cases, in addition to the capability examples
    assets/                       # the widget's own PNG/SVG files, with a LICENSE or a license field
    __golden__/                   # reference images for the tests
    price.test.ts
    README.md
packages/providers/               # @magicdashboard/providers
  package.json                    # exports: "." (runtime, server only) and "./manifest" (browser)
  src/index.ts                    # registry of runtimes
  src/manifest.ts                 # registry of manifests
  src/coingecko/
    manifest.ts                   # id, name, auth, hosts, quota, configSchema, capabilities (imports only sdk/manifest)
    index.ts                      # defineProvider(manifest, ...) — server only
    recordings/                   # recorded and redacted HTTP responses
    coingecko.test.ts
packages/capabilities/
  src/market-quote.ts             # defineCapability(...) + examples
```

- The registry (`index.ts`) is an explicit list that the compiler checks. It is in alphabetical order, so that two PRs do not change the same line.
- ESLint enforces the limits between folders (`eslint-plugin-boundaries` + `no-restricted-imports`). For the dependency table, see [ADR-0015](0015-types-package-and-dependencies.md) and [architecture §4](../architecture.md#4-repo-structure). It supersedes the previous table, which had no place for `Theme`, `Frame`, `SlotState` or the fonts.
- A change to one widget tests the full `widgets` package again (Turborepo caches for each package). Locally, use `vitest --changed`.

## Decision 2: widgets are pure JSX rendered with Satori

| Alternative | Result |
|---|---|
| **A.** Pure JSX component, with the CSS that Satori supports | **Selected.** The same component draws in the editor DOM and on the server (Satori → SVG → bitmap). |
| **B.** Drawing function on Canvas | Rejected: each widget calculates positions and text breaks manually. |
| **C.** Full HTML with headless Chromium | Only as a fallback engine if Satori is too slow on the Pi 2 ([ADR-0003](0003-render-engine-and-process.md)). It accepts the same JSX. |

### Satori rules that the SDK documents and the kit checks

From the README of Satori 0.64.x (the exact version is pinned in the lockfile): layout with flexbox and grid (Taffy engine), borders, `border-radius`, transforms, opacity, `lineClamp` and `textOverflow: ellipsis` (only on plain text without inline elements), TTF/OTF/WOFF/WOFF2 fonts.

- **Pure** components: no hooks and no state.
- **Inline styles** (`style={{...}}`), not `className`.
- `<img>` always has `width` and `height`.
- **There are no system fonts**: only the fonts from `packages/fonts` (extended Latin subsets + the symbols in use, for example ₿, °, ▲▼; [ADR-0016](0016-fonts-and-themes.md)). A glyph that is not in the fonts shows as an empty square. The kit finds it.
- **Emoji** only from an SVG set packaged in `packages/fonts` (no CDN: the render must work offline). We add it when a widget needs it ([ADR-0016](0016-fonts-and-themes.md)).
- The editor draws each widget inside a container with a **CSS reset equal to the Satori reset** (`display: flex`, `box-sizing: border-box`, `margin: 0`, `overflow: hidden`). It loads the **same fonts** with `@font-face`. The server makes the exact preview.

## Decision 3: widget and provider connect through capabilities and slots

### Capability

This block and the widget blocks compile with `tsc --strict --exactOptionalPropertyTypes` and Zod 4 together with the types from [architecture §5](../architecture.md#5-core-contracts) (verified 2026-12-04).

> **Note (2026-12-04):** the code is different from the private `canonical` in this block. `packages/capabilities` exports `canonicalJson`. It writes the same text as `JSON.stringify` with sorted keys (it leaves out `undefined` properties and uses `toJSON`), and it throws on values without a JSON text that is not ambiguous (`Map`, `Set`, class instances, `BigInt`). Thus `{a: undefined}` and `{}` give the same key. This is a **[PROPOSED]** default, see [ADR-0018](0018-phase-1-implementation-defaults.md).

> **Note (2026-12-06):** the code adds an optional `examples.query` (`z.input<Q>`) to `Capability` and `defineCapability` (card 1.29). The editor binds each slot of a new widget to `mock:<capability>` with this query, so the widget shows the example data before the user edits the query. An addition: a capability without it stays valid. This is a **[PROPOSED]** default that waits for the review of the maintainer, see [ADR-0018](0018-phase-1-implementation-defaults.md), row "Default binding".

```ts
// packages/capabilities/src/capability.ts — @magicdashboard/capabilities (zod, types)
import { z } from 'zod';
import { imageRefSchema, type Binding, type CapabilityId, type SnapshotKey } from '@magicdashboard/types';

export type Capability<Q extends z.ZodObject, D extends z.ZodType> = {
  id: CapabilityId;
  query: Q;
  data: D;
  examples: { full: z.input<D>; minimal: z.input<D> };
};

export const defineCapability = <Q extends z.ZodObject, D extends z.ZodType>(c: {
  id: string; query: Q; data: D; examples: { full: z.input<D>; minimal: z.input<D> };
}): Capability<Q, D> => ({ ...c, id: c.id as CapabilityId });

// JSON with sorted keys, after defaults are applied: {symbol:'BTC'} and {symbol:'BTC', currency:'USD'} give the same key
const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v !== null && typeof v === 'object'
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`
    : JSON.stringify(v);

export const snapshotKey = <Q extends z.ZodObject, D extends z.ZodType>(
  cap: Capability<Q, D>,
  binding: Pick<Binding, 'providerId' | 'connectionId' | 'query'>,
): SnapshotKey =>
  canonical({
    providerId: binding.providerId,
    capabilityId: cap.id,
    connectionId: binding.connectionId ?? null,
    query: cap.query.parse(binding.query),
  }) as SnapshotKey;

// packages/capabilities/src/market-quote.ts
export const marketQuote = defineCapability({
  id: 'market.quote',
  query: z.object({
    symbol: z.string().regex(/^[A-Z0-9]{1,10}$/).describe('Ticker in capital letters (BTC, ETH).'),
    currency: z.string().regex(/^[A-Z]{3,5}$/).default('USD').describe('ISO 4217 or ticker (USD, EUR, BTC).'),
  }),
  data: z.object({
    symbol: z.string(),
    price: z.number(),
    currency: z.string(),
    change: z.object({ '1h': z.number(), '24h': z.number(), '7d': z.number() }).partial()
      .describe('Percent change for each window. Each provider fills the windows that it has.'),
    icon: imageRefSchema.optional(),
  }),
  examples: {
    full: {
      symbol: 'BTC', price: 97_250.5, currency: 'USD',
      change: { '1h': 0.42, '24h': -1.85, '7d': 6.3 },
      icon: { url: 'https://assets.coingecko.com/coins/images/1/large/bitcoin.png', w: 64, h: 64 },
    },
    minimal: { symbol: 'BTC', price: 97_250.5, currency: 'USD', change: {} },
  },
});
```

- The capability **examples** supply the fixtures of all widgets, the provider kit and an **automatic mock provider** for each capability. Its id is `mock:<capabilityId>` (for example, `mock:market.quote`), and it returns the `full` example. The variants go in the id: `mock:<capabilityId>:minimal`, `:error` and `:slow` ([ADR-0018](0018-phase-1-implementation-defaults.md), Proposed). Thus a new widget does not need fixtures to start, and the editor always has example data.
- **Evolution:** only additive changes (optional data fields; query fields with a default). An incompatible change is a new capability (`market.quote.v2`), which can bring `fromV1(query)`. The v1 stays in the repo while a widget or provider uses it. To add or change a capability, a maintainer review is necessary (CODEOWNERS).
- **Canonical serialization of the query:** `snapshotKey()` applies the schema defaults (`cap.query.parse`). Then it serializes `{ providerId, capabilityId, connectionId, query }` as JSON with sorted keys. `{symbol:'BTC'}` and `{symbol:'BTC', currency:'USD'}` are the same key. It is the only function that makes a `SnapshotKey`.
- **Editor forms [PROPOSED]:** the editor generates these forms with `z.toJSONSchema(schema, { target: 'draft-07', io: 'input' })`: the `config` form, the query form of each slot and the `configSchema` form of a provider. `io: 'input'` makes the fields with a default optional. The editor draws the forms with rjsf and a custom validator that wraps the Zod schema (`safeParse`). The reason: `@rjsf/validator-ajv8` compiles with `new Function`, and the strict CSP blocks it. The validation that counts is the Zod validation on the server.

### Widget

```ts
// packages/sdk/src/widget/define.ts — entry point sdk/widget (compiled in card 1.8; index.ts re-exports z)
import type { z } from 'zod';
import type { Capability } from '@magicdashboard/capabilities';
import type { Ctx, ImageRef, SlotState, Theme } from '@magicdashboard/types';

type JsxElement = unknown; // Satori accepts any React-like tree
type AnyCapability = Capability<z.ZodObject, z.ZodType>;

// The literal types of `many` and `optional` decide what `render` receives
export type Slot<C extends AnyCapability, Many extends boolean, Optional extends boolean> = {
  readonly capability: C; readonly many: Many; readonly optional: Optional; readonly max?: number;
};
type AnySlot = Slot<AnyCapability, boolean, boolean>;
// Overloads with no generic for `optional`: a generic would be inferred as `boolean` from the context of defineWidget
export function slot<C extends AnyCapability>(capability: C, opts?: { many?: false; optional?: false }): Slot<C, false, false>;
export function slot<C extends AnyCapability>(capability: C, opts: { many?: false; optional: true }): Slot<C, false, true>;
export function slot<C extends AnyCapability>(capability: C, opts: { many: true; max: number; optional?: false }): Slot<C, true, false>;
export function slot<C extends AnyCapability>(capability: C, opts: { many: true; max: number; optional: true }): Slot<C, true, true>;

// A required single slot reaches render only as ok or stale; an optional slot in any state; a many slot as a list
export type ReadySlotState<T> = Extract<SlotState<T>, { status: 'ok' | 'stale' }>;
export type SlotValue<S> = S extends Slot<infer C, infer Many, infer Optional>
  ? boolean extends Many ? SlotState<z.output<C['data']>> | SlotState<z.output<C['data']>>[]
  : [Many] extends [true] ? SlotState<z.output<C['data']>>[]
  : [Optional] extends [false] ? ReadySlotState<z.output<C['data']>> : SlotState<z.output<C['data']>>
  : never;

// assets returns an opaque src: a data URI on the server (preloaded, synchronous for Satori), a blob/same-origin URL in the editor
export type Assets = { resolve(ref: ImageRef): string | null; local(file: string): string };

export type Size = { w: number; h: number };
export type RenderProps<S extends Record<string, AnySlot>, Cfg extends z.ZodObject> = {
  data: { [K in keyof S]: SlotValue<S[K]> }; config: z.output<Cfg>; size: Size; theme: Theme; assets: Assets; ctx: Ctx;
};
export type WidgetDefinition<S extends Record<string, AnySlot>, Cfg extends z.ZodObject> = {
  id: string;
  version: number;
  name: { es: string; en: string };
  data: S;
  config: Cfg;
  size: { min: Size; default: Size; max: Size };
  freshness: { maxAgeMs: number };
  migrations?: Record<number, (old: { config: unknown; bindings: unknown }) => { config: unknown; bindings: unknown }>;
  render(props: RenderProps<S, Cfg>): JsxElement; // method syntax: a specific widget is assignable to AnyWidget
};
export const defineWidget = <S extends Record<string, AnySlot>, Cfg extends z.ZodObject>(w: WidgetDefinition<S, Cfg>) => w;

// Registry that is injected into core (validation) and into the renderer
export type AnyWidget = WidgetDefinition<Record<string, AnySlot>, z.ZodObject>;
export type WidgetRegistry = { get(widgetType: string): AnyWidget | undefined; list(): readonly AnyWidget[] };

// Also in sdk/widget (card 1.8): renderWidget(def, props) (props as RenderProps, but each slot in any state),
// toSlotState, fmt, StaleBadge and the standard tiles (UnboundTile, LoadingTile, ErrorTile, UnsyncedIndicator).
```

```tsx
// packages/widgets/src/price/index.tsx
import { marketQuote } from '@magicdashboard/capabilities';
import { defineWidget, slot, z } from '@magicdashboard/sdk/widget';

export default defineWidget({
  id: 'price',
  version: 1,
  name: { es: 'Precio de un activo', en: 'Asset price' },
  data: { quote: slot(marketQuote) },
  config: z.object({ changeWindow: z.enum(['1h', '24h', '7d']).default('24h') }),
  size: { min: { w: 160, h: 90 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  render: ({ data, config, theme }) => {
    const q = data.quote;
    if (q.status !== 'ok' && q.status !== 'stale') return null; // the SDK draws error/unbound/loading before the call
    const change: number | undefined = q.value.change[config.changeWindow];
    const color = (change ?? 0) >= 0 ? theme.colors.positive : theme.colors.negative;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', color: theme.colors.fg }}>
        <span>{q.value.price}</span>
        {change === undefined ? null : <span style={{ color }}>{change}</span>}
      </div>
    );
  },
});

// packages/widgets/src/ticker/index.tsx — more than one asset
export default defineWidget({
  id: 'ticker', version: 1, name: { es: 'Ticker', en: 'Ticker' },
  data: { quotes: slot(marketQuote, { many: true, max: 6 }) },
  config: z.object({}),
  size: { min: { w: 160, h: 60 }, default: { w: 400, h: 80 }, max: { w: 800, h: 160 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  render: ({ data }) => /* data.quotes: SlotState<...>[] */ null,
});
```

For the `tsc` check, the `render` of `price` returns an object with the same fields, not JSX. In the real widget, the numbers go through `fmt.price` and `fmt.percent`.

What `render` receives:

| Prop | Content |
|---|---|
| `data.<slot>` | `SlotState` ([architecture §5](../architecture.md#5-core-contracts)): `unbound`, `loading`, `ok` (`value`, `observedAt`), `stale` (`value`, `observedAt`, `lastError?`) or `error` (`error`, no value). With `many: true`, a list of `SlotState`. |
| `config` | The validated config of the widget. |
| `size` | `{ w, h }` in pixels of the 800×480 canvas. |
| `theme` | Semantic tokens of the `DisplayProfile` (`fg`, `bg`, `muted`, `positive`, `negative`, `accent`, `warning`) and fonts. |
| `assets` | Resolved images: `assets.resolve(imageRef)` for data images (`string \| null`), `assets.local('logo.png')` for images in the widget folder (`string`). They return an **opaque** `src`: on the server, a data URI that is already loaded (Satori is synchronous and never downloads anything); in the editor, a `blob:` URL or a same-origin URL. The widget never makes or changes this `src`. |
| `ctx` | `{ now, locale, timeZone }`. `now` is rounded to the minute, and is `null` if the clock is unsynced ([architecture §5](../architecture.md#unsynced-clock)). It is the only source of time: ESLint prohibits `Date` in `widgets/`. |

- The SDK has format helpers with `Intl`. They receive `ctx` for the locale and the time zone: `fmt.price(ctx, n, currency)`, `fmt.percent(ctx, n)`, `fmt.time(ctx, iso)`, `fmt.date(ctx, iso)`. There is no `relativeTime`: "N min ago" would change the frame on each refresh.
- **States** (full rules in [architecture §5, "`SlotState` rules"](../architecture.md#slotstate-rules)):
  - A slot is **mandatory**, unless it is declared with `slot(cap, { optional: true })`. If a mandatory slot is in `unbound`, `loading` or `error`, the SDK draws the related standard tile **and does not call `render`**. Thus the widget receives only `ok` and `stale` in its mandatory slots. An optional slot can arrive in any state.
  - `error` means **no value**. If a request fails and a previous value exists, the slot becomes `stale` with `lastError`.
  - `stale` is calculated at render time, for each slot, with the `freshness.maxAgeMs` of the widget.
  - **`many` slots:** the widget always receives the list, and each item has its own `SlotState`. A mandatory `many` slot makes the standard tile only if the list is empty, or if **no** item is in `ok` or `stale`.
  - The step `Snapshot` → `SlotState` is a pure function `toSlotState(snapshot | undefined, binding | null, maxAgeMs, ctx)` in `sdk/widget`: binding `null` → `unbound`; no snapshot, or no `value` and no `lastError` → `loading`; no `value` with `lastError` → `error`; with `value` → `ok` or `stale` (with `lastError` if the last request failed).
  - The widget decides how to show `stale` (the SDK gives `<StaleBadge>`). To keep the frame the same on each refresh, a fixed indicator or an absolute time shows "stale", not "N min ago".
- `presets` (example configurations, for example BTC/USD) are **postponed** until after the MVP.

### Provider

`sdk/manifest` and `sdk/provider` re-export `z`, as `sdk/widget` does. Card 1.9 made the signatures below. They are taken from the compiled `.d.ts` files of `packages/sdk/dist` (reformatted, comments removed, some types written inline). The example at the end compiles: `packages/sdk/src/provider/types.test.ts` has the same code (with the `normalize` step written in the function), and `pnpm turbo typecheck` checks it.

```ts
// @magicdashboard/sdk/manifest — no network code, no provider runtime (the editor imports it)
export type AnyCapability = Capability<z.ZodObject, z.ZodType>;
export type ProviderAuth =
  | { readonly kind: 'none' }
  | { readonly kind: 'apiKey'; readonly in: 'header' | 'query'; readonly name: string; readonly optional: boolean }
  | { readonly kind: 'bearer'; readonly optional: boolean };
export type ProviderQuota = { readonly perMinute?: number; readonly perMonth?: number };
export type ProviderManifest<Cfg extends z.ZodObject = z.ZodObject> = {
  readonly id: ProviderId;
  readonly name: { readonly es: string; readonly en: string };
  readonly auth: ProviderAuth;
  readonly configSchema: Cfg;
  readonly hosts: readonly string[];          // the only hosts that the `http` can request (HTTPS)
  readonly quota: ProviderQuota;
  readonly provides: readonly AnyCapability[];
};
export declare const noAuth: () => ProviderAuth;
export declare const apiKey: (opts: { in: 'header' | 'query'; name: string; optional?: boolean }) => ProviderAuth;
export declare const bearer: (opts?: { optional?: boolean }) => ProviderAuth;
export declare const defineProviderManifest: <Cfg extends z.ZodObject>(m: ProviderManifestInput<Cfg>) => ProviderManifest<Cfg>;
// Mock providers: the editor lists them from here (card 1.31)
export declare const mockVariants: readonly ['full', 'minimal', 'error', 'slow'];
export type MockVariant = (typeof mockVariants)[number];
export declare const mockProviderId: (capabilityId: string, variant?: MockVariant) => ProviderId;
export declare const mockManifest: (capability: AnyCapability, variant: MockVariant) => ProviderManifest<z.ZodObject<{}>>;
export declare const mockManifests: (capabilities: readonly AnyCapability[]) => ProviderManifest<z.ZodObject<{}>>[];

// @magicdashboard/sdk/provider — server only
export declare class ProviderError extends Error {
  readonly name = 'ProviderError';
  readonly code: SlotErrorCode;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;
  constructor(code: SlotErrorCode, message: string, options?: { status?: number; retryAfterMs?: number; cause?: unknown });
  static fromStatus(status: number, options?: { retryAfterMs?: number; cause?: unknown }): ProviderError;
}
export declare const codeForStatus: (status: number) => SlotErrorCode;  // 401/403 auth, 429 rate_limited, 5xx upstream, else unknown
export declare const toSlotError: (error: unknown) => SlotError;        // ProviderError → its code; anything else → unknown
export declare const slotError: (code: SlotErrorCode, status?: number) => SlotError;  // the fixed text of the code

export type AbortSignalLike = {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
};
export type HttpRequest = {
  method?: 'GET' | 'POST';
  query?: Readonly<Record<string, string | number | boolean>>;
  headers?: Readonly<Record<string, string>>;
  body?: string;
};
export type HttpResponse = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;  // names in lowercase
  text(): Promise<string>;
  json(): Promise<unknown>;
};
// What the composition root injects (card 1.17 implements it): an absolute https: URL, a response
// for any status; a network failure throws ProviderError('network', ...).
export type HttpClient = { request(url: string, init: HttpRequest & { signal: AbortSignalLike }): Promise<HttpResponse> };
// What the provider receives: only a 2xx response; another status throws mapError(res) ?? ProviderError.fromStatus(status).
export type Http = {
  get(url: string, init?: Omit<HttpRequest, 'method' | 'body'>): Promise<HttpResponse>;
  request(url: string, init?: HttpRequest): Promise<HttpResponse>;
};
export type MapError = (response: HttpResponse) => ProviderError | undefined;

export type FetchContext<Q, Cfg> = { query: Q; config: Cfg; http: Http; signal: AbortSignalLike };
export type FetchHandler<Cfg = Record<string, unknown>> = (ctx: FetchContext<Record<string, unknown>, Cfg>) => Promise<unknown>;
export type ProviderDefinition<Cfg extends z.ZodObject> = {
  fetch: Readonly<Record<string, FetchHandler<z.output<Cfg>>>>;  // one function for each capability of provides
  mapError?: MapError;
  testConnection?: (ctx: { config: z.output<Cfg>; http: Http; signal: AbortSignalLike }) => Promise<void>;
};
export type Provider<Cfg extends z.ZodObject = z.ZodObject> = ProviderDefinition<Cfg> & { readonly manifest: ProviderManifest<Cfg> };
export type AnyProvider = Provider<z.ZodObject>;
export declare const defineProvider: <Cfg extends z.ZodObject>(manifest: ProviderManifest<Cfg>, definition: ProviderDefinition<Cfg>) => Provider<Cfg>;
export declare const fetcher: <C extends AnyCapability, Cfg = Record<string, unknown>>(
  capability: C,
  fn: (ctx: FetchContext<z.output<C['query']>, Cfg>) => Promise<z.input<C['data']>>,
) => FetchHandler<Cfg>;

export type Timers = { after(ms: number, callback: () => void): () => void };  // returns a cancel function
export declare const systemTimers: () => Timers;
export declare const PROVIDER_TIMEOUT_MS = 10000;
export type ProviderResult<T> = { ok: true; data: T } | { ok: false; error: SlotError };
export declare const runProvider: <D extends z.ZodType>(
  provider: AnyProvider,
  capability: Capability<z.ZodObject, D>,
  options: { query: unknown; config: unknown; http: HttpClient; timers: Timers; timeoutMs?: number },
) => Promise<ProviderResult<z.output<D>>>;
export declare const SLOW_MOCK_DELAY_MS = 5000;
export declare const mockProvider: (capability: AnyCapability, variant: MockVariant, options: { timers: Timers }) => AnyProvider;
export declare const mockProviders: (capabilities: readonly AnyCapability[], options: { timers: Timers }) => AnyProvider[];
```

In the compiled files, `FetchHandler` and `testConnection` use a method type, so that a provider with a specific configuration is assignable to `AnyProvider`. The ids of the capabilities are not literal types (`CapabilityId`), so a plain function in `fetch` receives `query: Record<string, unknown>`. `fetcher(capability, fn)` gives `fn` the query type and the data type of the capability. `defineProvider` throws a `RangeError` when the module loads if `fetch` and `provides` do not have the same capabilities.

The runner (`runProvider`) never throws. It validates the query (with the defaults of the schema) and the configuration, calls the fetch function, validates the data against the capability schema and gives a `SlotError` for each failure. The message of a `SlotError` is a fixed text of the SDK with the HTTP status, never the text of the provider or of the service: that text can contain a URL with a credential (AGENTS.md rule 9).

```ts
// packages/providers/src/coingecko/manifest.ts — no network code
import { defineProviderManifest, apiKey, z } from '@magicdashboard/sdk/manifest';
import { marketQuote } from '@magicdashboard/capabilities';

export const manifest = defineProviderManifest({
  id: 'coingecko',
  name: { es: 'CoinGecko', en: 'CoinGecko' },
  auth: apiKey({ optional: true, in: 'header', name: 'x-cg-demo-api-key' }),
  configSchema: z.object({ plan: z.enum(['demo', 'pro']).default('demo') }),
  hosts: ['api.coingecko.com', 'assets.coingecko.com'],
  quota: { perMinute: 30, perMonth: 10_000 },
  provides: [marketQuote],
});

// packages/providers/src/coingecko/index.ts — server only
import { defineProvider, fetcher, ProviderError } from '@magicdashboard/sdk/provider';

export default defineProvider(manifest, {
  fetch: {
    [marketQuote.id]: fetcher(marketQuote, async ({ query, http }) => {
      const res = await http.get('https://api.coingecko.com/api/v3/simple/price', {
        query: { ids: query.symbol.toLowerCase(), vs_currencies: query.currency.toLowerCase() },
      });
      return normalize(await res.json());
    }),
  },
  mapError: (res) => {
    if (res.status !== 429) return undefined;
    // Retry-After in seconds. An HTTP-date or no header → 60 s.
    const seconds = Number(res.headers['retry-after']);
    return ProviderError.fromStatus(429, { retryAfterMs: Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 60_000 });
  },
  testConnection: async ({ http }) => {
    await http.get('https://api.coingecko.com/api/v3/ping');
  },
});
```

## Decision 4: what the SDK does for the plugin author

| What | How | Pattern | When |
|---|---|---|---|
| **Fetch skeleton** | auth → retries → `http` → **validate against the schema** → map errors → snapshot. The provider only requests and normalizes. | Template Method | Phase 1 |
| **Timeout and retries** | `cockatiel` (or `p-retry`) with `AbortSignal.timeout`. Phase 1 (card 1.9): one attempt, timeout of 10 s through the injected `Timers` port, not `AbortSignal.timeout` ([ADR-0018](0018-phase-1-implementation-defaults.md), Proposed). A 429 obeys `Retry-After`. Other 4xx errors and schema errors get no retry. With `oauth2`, a 401 starts **one** token refresh before it becomes an auth error. Phase 2 (card 2.7): retries with the backoff of `cockatiel` on the injected `Timers` ([ADR-0018](0018-phase-1-implementation-defaults.md), Proposed). | Decorator | Phase 1 (minimum), Phase 2 (full) |
| **Quota** | Token bucket for each `(provider, connection)` from `quota`, with a persisted monthly counter. If the budget is not sufficient, the scheduler makes the intervals longer and the editor shows a warning. Card 2.7: a sliding minute window in memory and a UTC calendar month counter in `quota-counters.json` ([ADR-0018](0018-phase-1-implementation-defaults.md), Proposed). | Decorator | Phase 2 (before the first real provider) |
| **Restricted network** | `http` gets only to the `hosts` of the manifest, through HTTPS. It validates each redirect again. It blocks private, loopback and link-local IPs after DNS resolution. It has size limits. It injects credentials and redacts them from logs and errors. | Proxy | Phase 1 |
| **Auth** | `apiKey({ in, name })`, `bearer()`, and `oauth2` on `oauth4webapi` (Phase 4). Token refresh one at a time for each connection. The provider receives the applied credential, not the vault. | Strategy | 1 / 4 |
| **Shared data** | Snapshots for each `SnapshotKey`, shared between widgets. | Flyweight | Phase 1 |
| **Manifest separate from the runtime** | `manifest.ts` has no network code, and the editor can import it; `index.ts` is server only. | Facade | Phase 1 |
| Circuit breaker, `fetchBatch`, SDK cache | **Postponed.** The scheduler already spaces the requests, and the snapshot store already keeps the last valid data. | — | After the MVP |

### Honest security limits

- **Widgets:** the lint prohibits network, Node APIs, `Date`, `dangerouslySetInnerHTML`, and `src` or `url()` in styles if the value does not come from `assets.resolve`/`assets.local`. The renderer rejects elements and attributes that are not on an allowlist. The editor serves a **strict CSP** (`default-src 'self'; img-src 'self' data: blob:; connect-src 'self'`). Text from external APIs always goes as text, never as markup.
- **Providers:** they run in the same process as the vault. **A merged provider is trusted code.** The allowlist and the SDK auth give protection against errors, not against a malicious author: ESLint is not a security boundary. Real controls: CODEOWNERS and mandatory review of `providers/**`, `capabilities/**` and the lockfile; a provider does not add dependencies without a review; CI without secrets for PRs from forks. Isolation of providers in a process without vault access stays as a future ADR, if necessary.

## Persistence and evolution of plugins

- A saved instance records `instanceId`, `widgetType`, `widgetVersion`, `layout`, `config` and, for each slot, `{ providerId, connectionId?, query }` (a list if the slot is `many`).
- **Migrations:** `migrations: { 2: ({ config, bindings }) => ({ config, bindings }) }`. They cover config **and** bindings (slot renames, a change to `market.quote.v2`). The kit tests them with a fixture of the previous version.
- **Removed or changed plugin:** on **read**, an instance with an unknown widget, or with a `widgetVersion` newer than the code, becomes "not available". It shows a placeholder tile and a warning in the editor, and it stays in the data on save and export. A binding whose provider does not exist, or does not provide the capability any more, becomes `unbound`. The scheduler skips it, and the editor asks for a new assignment. On **write** (API), the server rejects an unknown id.
- **CI:** fails if a PR removes a widget or provider, removes a capability from `provides` or increases `version` without a migration and a fixture of the previous version (except with explicit approval of the maintainer).

## Contributor experience

1. `pnpm turbo gen widget` (or `provider`, `capability`) creates the folder from a template and adds it to the registry. The result is a widget that already compiles and passes the kit.
2. `pnpm preview <widget>` writes PNGs with the **real renderer** for each example, in the minimum, default and maximum sizes. The editor playground (`/playground/:widget`) is **postponed**: `pnpm preview` is sufficient for contributors.
3. `pnpm --filter @magicdashboard/widgets test <id>` runs the kit from `packages/plugin-testing`: full and minimal examples, loading/stale/error/unbound states, missing glyphs, colors that are not theme tokens, migrations and golden images.
4. **Golden images:** they are generated and compared only in the CI container, with a pixel tolerance. `pnpm golden:update` generates them again in the same container. CI uploads the visual diff as an artifact.
5. Providers: `pnpm record <provider>` records responses through the same `http` that redacts credentials. CI runs gitleaks on `recordings/`. The kit checks valid data for each capability, normalized 401/429/timeout, and that no request goes to a host that is not in `hosts`.
6. Each `assets/` folder declares the license of its files (branded logos, icons, OFL fonts). CI checks it.
7. The PR includes preview screenshots. `docs/plugins.md` and `CONTRIBUTING.md` explain all of this with `price` as the example.

> **Note (2026-12-06, card 1.37):** the commands are `pnpm gen widget|provider|capability <id>`, not `pnpm turbo gen` (ADR-0018, row "Plugin generators"), and the widgets use the `el()` element helper of their folder, not JSX. [`docs/plugins.md`](../plugins.md) and [`CONTRIBUTING.md`](../../CONTRIBUTING.md) describe the commands and the code that exist, with a new widget of `market.quote` as the example. There is no CI and no gitleaks: the checks are local. These are **[PROPOSED]** defaults ([ADR-0018](0018-phase-1-implementation-defaults.md), rows "Contributor documents" to "Repository tests and new plugins").

## Consequences

- A widget is a folder with a component and a schema. The example data comes from the capability.
- All plugins are compiled into the server. This is correct for tens of plugins. For hundreds, it would be necessary to load them lazily, without a change to the contract.
- [ADR-0003](0003-render-engine-and-process.md) is limited to engines that accept JSX.

## Open questions

- npm scope: resolved, `@magicdashboard` (tano, 2026-12-04).
- Languages that the product supports (RFP: "configurable language"). The names use `{ es, en }` from the start.
