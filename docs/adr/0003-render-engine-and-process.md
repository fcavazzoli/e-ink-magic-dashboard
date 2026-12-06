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

## Benchmark status (card 1.40, 2026-12-06)

The status of this ADR **does not change**: the rasterizer and the separate process are still **Pending**. The tools for the decision exist only on the branch `card/1.40`. That branch is pushed as a branch and is **not merged into `master`** until the numbers of the Pi 2 choose the rasterizer.

What the branch has:

- The three implementations behind the same port: `@magicdashboard/renderer/resvg` (the default, unchanged), `@magicdashboard/renderer/resvg-wasm` and `@magicdashboard/renderer/sharp` ([ADR-0018](0018-phase-1-implementation-defaults.md), row "Benchmark rasterizers"). The port accepts an asynchronous result, because `sharp` has only an asynchronous API (row "Rasterize port"). `createServer` gets the rasterizer from its caller; only the benchmark gives one that is not `resvgRasterize`.
- The example dashboard `docs/examples/benchmark.json` (`price` ×4 + `welcome`) **[PROPOSED]** (row "Benchmark dashboard").
- The benchmark `node dist/bench/main.js` of `apps/server`, which runs from the armv7 artifact with plain `node` (row "Rasterizer benchmark"). It gives, for each rasterizer, the cold time per tile and per frame at start-up and after a dashboard change, the peak RSS, the swap and the API latency during the renders.
- Smoke runs on a Mac and in the armv7 container (QEMU). They prove that the benchmark and the three rasterizers run on 32-bit ARM. **Their times are not valid results.**

What is missing for the decision:

1. The run on the real Pi 2 with Node 22: item 3 of [`hardware/checklist.md`](../hardware/checklist.md). It depends on item 2 (the artifact on the Pi, card 1.39).
2. The board revision of the Pi 2: the libvips of `sharp` 0.35.6 is marked ARMv8, and the Pi 2 v1.1 is ARMv7 (row "Benchmark ARM binaries"). If `sharp` cannot start on the Pi, it is out of the comparison.
3. tano confirms the thresholds (< 10 s per full frame and no swap, **[PROPOSED]**), then selects the simplest option that meets them, and decides if the render goes to a separate process (from the API latency during the render).
4. After the choice: the image cache (card 1.20) needs a synchronous port (`SyncRasterize`) and always uses `@resvg/resvg-js`. If the choice is `sharp`, the image normalization needs a change, or `@resvg/resvg-js` stays only for the images. The unused rasterizers and their dependencies leave the renderer. `sharp` goes into `allowBuilds` only if its version then has an install script (the owner approved the entry on 2026-12-06; `sharp` 0.35.6 does not need it).
