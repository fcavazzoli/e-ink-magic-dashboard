# ADR-0003 — Render engine, and separate process or module

- **Status:** Partly accepted (JSX with Satori, render per tile, contract). Proposed: default rasterizer (`@resvg/resvg-js` behind a port), PNG with `fast-png`, and benchmark thresholds. Pending: final choice after the benchmark on the Pi 2 at the end of Phase 1 (rasterizer and separate process)
- **Date:** 2026-12-04
- **Related:** RFP §3.1, §9.2, §18.7; INV-005, INV-016; [ADR-0010](0010-os-platform-and-node.md), [ADR-0011](0011-widgets-and-providers-as-plugins.md), [ADR-0012](0012-display-profile.md); [review](../review-2026-12-04.md) F7

## Context

The system must convert `dashboard + snapshots` into a static 800×480 frame without an open browser, on a Pi 2 (1 GB, ARMv7, Node 22). The RFP recommends against Chromium as a mandatory dependency.

## What is decided (you can implement it)

- **The widgets are JSX** ([ADR-0011](0011-widgets-and-providers-as-plugins.md)). The engine must accept JSX: **Satori** (JSX → SVG) does the layout.
- **Render per tile:** the renderer renders each widget to an RGBA bitmap of its box. A widget that fails produces an error tile and does not break the other tiles. The renderer composes the tiles by `zIndex` on the background into an 800×480 `Frame`. Dithering occurs one time only, on the composed frame ([ADR-0012](0012-display-profile.md)).
- **Contract:** `renderDashboard(dashboard, slots, { registry, theme, fonts, assetsFor, ctx }) → Promise<Frame>` (Satori is asynchronous). `slots` is a `Map<WidgetInstanceId, Record<string, SlotState | SlotState[]>>` that is already resolved. `core` makes it with the snapshots, `snapshotKey` and `toSlotState`, so the renderer does not depend on `capabilities`. `assetsFor(instance)` returns the `Assets` of that widget (its local files and the images of its data). It is deterministic for the same input (`ctx.now` rounded to the minute, or `null`). The `WidgetRegistry` is **injected**: the renderer never imports `widgets` ([ADR-0015](0015-types-package-and-dependencies.md)).
- **Fonts:** the fonts of `packages/fonts` ([ADR-0016](0016-fonts-and-themes.md)), subset and included in the repo. The renderer loads them into memory one time and uses them again. No system fonts.
- The renderer runs inside `apps/server` until the benchmark shows a different result.

## Default to start (Proposed)

This default lets the renderer card ([plan](../plan.md), Phase 1) start before the benchmark:

- **[PROPOSED] Rasterize port:** `rasterize(svg: string, w: number, h: number) → Uint8Array` (RGBA, `w × h × 4` bytes). The renderer knows only this port. The composition root injects the implementation.
- **[PROPOSED] Default implementation:** `@resvg/resvg-js`. The benchmark can replace it with another option from the table below, with no change to the renderer or the widgets.
- **[PROPOSED] Encode PNG with `fast-png`** for the file profile, `pnpm render`, `pnpm preview` and the golden images. It is pure JavaScript, with no native module and no Node APIs. It also runs in the browser, where the pure entry of `display` runs.

## What the benchmark decides

**SVG → bitmap rasterizer:**

| Option | For | Against |
|---|---|---|
| `@resvg/resvg-js` (native) | Fast; publishes a `linux-arm-gnueabihf` binary | No release since 2.6.2 (March 2024): maintenance risk |
| `@resvg/resvg-wasm` | Same engine, no native binary | Slower |
| `sharp` (libvips) | Maintained, ARM prebuild, also composes and encodes PNG | Larger dependency |

**Fallback** if Satori is too slow: headless Chromium with the same JSX.

**Tile cache by hash:** only if the benchmark shows that it is expensive to render all tiles again in each refresh. The key would include the widget, version, config, the `SlotState` of each slot, the bytes of the images, size, theme, fonts, `ctx` and the SDK/renderer versions.

**Separate process (worker):** only if the render blocks the API in a noticeable way.

## Criterion

Do the benchmark **at the end of Phase 1** (benchmark card of the [plan](../plan.md)), on the real Pi 2 with Node 22, with the example dashboard. It compares `@resvg/resvg-js`, `@resvg/resvg-wasm` and `sharp` behind the same `rasterize` port. It measures the time per tile and per full frame from cold (start-up and dashboard change), the peak RAM, and the API latency during the render.

**[PROPOSED] Thresholds:** less than **10 s per full frame** and **no swap**. Choose the simplest option that meets them. tano confirms them.
