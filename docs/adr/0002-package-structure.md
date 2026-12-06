# ADR-0002 — Package structure and ports/adapters

- **Status:** Superseded by [ADR-0011](0011-widgets-and-providers-as-plugins.md) (2026-12-04)
- **Date:** 2026-12-04
- **Related:** RFP §3.4, INV-004, INV-010, INV-015; project rule "keep it simple"

> Superseded: with this structure, a new widget made changes necessary in four shared packages. See ADR-0011.
>
> **Note (2026-12-06):** the first price provider is Coinbase Exchange, not CoinGecko ([ADR-0019](0019-price-provider-coinbase.md)). The table below stays as a record.

## Context

RFP §3.4 proposes a hexagonal architecture with approximately 13 packages (`domain`, `contracts`, `ui-renderer`, `provider-sdk`, `display-agent`, `adapters/*`, …). It says that this is a recommendation, not an approved structure. The important point is that the domain and the contracts do not depend on the hardware.

## Decision

Keep ports and adapters, but with 6 packages:

| Package | Contains |
|---|---|
| `packages/core` | Domain + contracts (previously `domain` + `contracts` + `provider-sdk`): types, Zod schemas, interfaces `ProviderAdapter`, `DisplayAdapter`, `Clock` |
| `packages/providers` | Provider adapters (mock, CoinGecko, weather, GitHub, Gmail) |
| `packages/renderer` | `renderDashboard()`, Spectra 6 palette, dithering |
| `packages/display` | Output adapters (PNG file, LCD, Waveshare HAT E) |
| `apps/server` | API, persistence, vault, scheduler, coordinator, buttons (previously `server` + `display-agent` + `adapters/persistence` + `adapters/network`) |
| `apps/editor` | React |

Persistence and network are not separate packages, because only `apps/server` uses them. We extract them when a second consumer needs them.

## Rejected alternative

Copy the RFP layout exactly. It adds packages with only one consumer, more `package.json` files, more build configuration and more jumps to read the code. It gives no better isolation: the real isolation comes from the fact that `core` does not depend on anything.

## Consequences

- `apps/server` starts as one process. If the render or the SPI driver needs its own process ([ADR-0003](0003-render-engine-and-process.md)), we add `apps/display-agent`, which uses `renderer` and `display` again with no changes.
- A new provider is one file in `packages/providers` plus its conformance test. It does not change `core`, unless it adds a new capability.
