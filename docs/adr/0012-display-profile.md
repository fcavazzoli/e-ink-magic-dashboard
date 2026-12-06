# ADR-0012 — DisplayProfile: compatible families for each display

- **Status:** Accepted (tano, 2026-12-04). Proposed: capabilities and diffBounds (ADR-0017)
- **Revised:** 2026-12-04: generic profile, pure entry point separate from the adapters, `present` with a request object
- **Date:** 2026-12-04
- **Related:** RFP §2.3, §9, §12.3, §15.2.10; INV-004, INV-005, INV-008, INV-015; [pattern review](../design-patterns.md) C4, C5; [review](../review-2026-12-04.md) F4, F5; [ADR-0005](0005-refresh-coordinator.md), [ADR-0009](0009-e6-format-hat-e.md), [ADR-0015](0015-types-package-and-dependencies.md), [ADR-0017](0017-prepare-partial-refresh.md)

> **Note (2026-12-06): no LCD in the MVP.** tano (the owner) dropped the HDMI LCD MVP: the Waveshare 7.3" HAT (E) is the MVP display ([ADR-0020](0020-e-ink-hat-e-is-the-mvp-display.md)). The LCD column of the table, `lcdProfile`, the `/dev/fb0` adapter and the "LCD" item of the decision are not part of the MVP, and no card builds them now (card 2.1 is dropped). The design does not change: a different display is a new profile. The text below stays as a record.

> **Note (2026-12-06): the HAT (E) adapter runs the official Python driver.** tano chose the Python helper, not `spi-device` ([ADR-0021](0021-hat-e-through-the-official-python-driver.md)). The `SpiPort` and `GpioPort` of the code block below are not used: `hatEDevice(options)` in `display/adapters` takes the options of the helper adapter (card 3.2). The `DisplayAdapter` contract does not change: `present()` rejects when the refresh fails, the panel sleeps with PWR cut after each refresh, and `sleep()` rejects only if it could not cut PWR.

## Context

Each display needs a set of parts that **must match**:

| Part | PNG file | 7" LCD | HAT (E) |
|---|---|---|---|
| Adapter (init, present, sleep) | write a file | write to `/dev/fb0` | SPI + BUSY + sleep + PWR |
| Palette | free RGB | free RGB | 6 colors (indices + nominal RGB + measured RGB) |
| Dithering | none | none | error diffusion only on pixels that are not palette colors |
| Encoding | PNG | framebuffer format (RGB565/XRGB8888) | 4 bits for each pixel ([ADR-0009](0009-e6-format-hat-e.md)) |
| Refresh policy | no cooldown | no cooldown | 180 s minimum, maintenance every 24 h |
| Default theme | RGB tokens | RGB tokens | tokens = palette colors |

In [ADR-0002](0002-package-structure.md) (superseded), these parts were in different packages. Nothing prevented an incorrect combination (for example, a refresh of the e-paper every second).

## Decision

We use a light form of the Abstract Factory pattern. Each display exports its **profile** (the family of pure parts that must match). Separately, it exports a function that creates its **adapter**.

- `packages/display` has two entry points:
  - **`.`** (pure, works in the browser): the types `DisplayProfile`, `DisplayAdapter`, `PresentRequest`, the palettes, `toPalette`, the themes, the policies, `diffBounds` and the profiles `fileProfile`, `lcdProfile` and `hatE`.
  - **`./adapters`** (server only): the file, `/dev/fb0` and SPI adapters, and `hatEDevice(deps)`, which puts the profile and the adapter together in a `DisplayDevice`.
- The profile is **generic** in the frame type that it makes: `DisplayProfile<Frame>` for file and LCD (free RGB), `DisplayProfile<IndexedFrame>` for HAT E. Thus `encode` receives exactly what `toPalette` made, and the compiler checks it. The coordinator is also generic (`createCoordinator<F>(device: DisplayDevice<F>)`).
- The frame types (`Frame`, `IndexedFrame`, `PaletteEntry`, `Rect`) and `Theme` are in `@magicdashboard/types` ([ADR-0015](0015-types-package-and-dependencies.md)).

This block compiles with `tsc --strict` together with [architecture §5](../architecture.md#5-core-contracts) (verified 2026-12-04):

```ts
// packages/display — entry point "." (pure, works in the browser) and "./adapters" (server only)
import type { DisplayCapabilities, Frame, IndexedFrame, PaletteEntry, PresentRequest, Rect, RefreshPolicy, Theme } from './types';

export interface DisplayAdapter {
  initialize(): Promise<void>;                 // opens ports (SPI, GPIO, file); does not touch the panel
  present(req: PresentRequest): Promise<void>; // panel init + transfer + wait for BUSY with a timeout
  sleep(): Promise<void>;                      // deep sleep and ALWAYS cuts PWR, also when the sleep command fails;
                                               // rejects only if it could not cut PWR. Valid also if nothing was presented before.
  dispose(): Promise<void>;                    // closes ports
}

export type DisplayProfile<F extends Frame | IndexedFrame> = {
  readonly id: string;                         // 'file', 'lcd', 'hat-e', ...; to add a display, add a profile
  readonly palette?: readonly PaletteEntry[];  // absent = free RGB
  readonly toPalette: (frame: Frame) => F;      // quantize + dithering (Strategy)
  readonly encode: (frame: F) => Uint8Array;    // native format; only the presenter uses it
  readonly refreshPolicy: RefreshPolicy;
  readonly capabilities: DisplayCapabilities;
  readonly theme: Theme;
};

// What the coordinator receives: pure profile + adapter (only the coordinator has the adapter)
export type DisplayDevice<F extends Frame | IndexedFrame> = { profile: DisplayProfile<F>; adapter: DisplayAdapter };

// Difference between two frames of the same type: null = equal. Today it decides "nothing changed"; later it gives the partial window.
export const diffBounds = <F extends Frame | IndexedFrame>(prev: F, next: F): Rect | null => {
  const bpp = next.kind === 'rgb' ? 3 : 1;
  const a = prev.kind === 'rgb' ? prev.pixels : prev.indices;
  const b = next.kind === 'rgb' ? next.pixels : next.indices;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let i = 0; i < b.length; i++) {
    if (a[i] === b[i]) continue;
    const p = Math.floor(i / bpp), x = p % next.width, y = Math.floor(p / next.width);
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
};

declare const SPECTRA6: readonly PaletteEntry[];
declare const DIRECT_MAPPING_DISTANCE: number;          // 24 (ADR-0016)
declare const spectra6Theme: Theme;
declare const fileTheme: Theme;
declare const ditherToPalette: (f: Frame, p: readonly PaletteEntry[], o: { directDistance: number }) => IndexedFrame; // ADR-0018, row "HAT (E) dithering details"
declare const packNibbles: (f: IndexedFrame) => Uint8Array;
declare const encodePng: (f: Frame) => Uint8Array;   // fast-png (pure JS, also runs in the browser)

export const hatE: DisplayProfile<IndexedFrame> = {
  id: 'hat-e',
  palette: SPECTRA6,
  toPalette: (frame) => ditherToPalette(frame, SPECTRA6, { directDistance: DIRECT_MAPPING_DISTANCE }),
  encode: packNibbles,                                    // Phase 1 (pure); validated against the Phase 0 fixture in Phase 3
  refreshPolicy: { minIntervalMs: 180_000, maintenanceEveryMs: 24 * 3_600_000, maxPartialsBeforeFull: 0 },
  capabilities: { partial: false },
  theme: spectra6Theme,
};

export const fileProfile: DisplayProfile<Frame> = {
  id: 'file',
  toPalette: (frame) => frame,
  encode: encodePng,
  refreshPolicy: { minIntervalMs: 0, maxPartialsBeforeFull: 0 },
  capabilities: { partial: false },
  theme: fileTheme,
};

// "./adapters" (server only)
export type SpiPort = { transfer(bytes: Uint8Array): Promise<void> };
export type GpioPort = { write(line: number, value: 0 | 1): Promise<void>; waitFor(line: number, value: 0 | 1, timeoutMs: number): Promise<void> };
declare const createHatEAdapter: (deps: { spi: SpiPort; gpio: GpioPort }) => DisplayAdapter;
export const hatEDevice = (deps: { spi: SpiPort; gpio: GpioPort }): DisplayDevice<IndexedFrame> => ({
  profile: hatE, adapter: createHatEAdapter(deps),
});
```

- **`toPalette` and `encode` are separate.** The editor preview uses `toPalette` and converts the indices to `measuredRgb`. Thus the preview is as near as possible to the real panel. Only the coordinator uses `encode`, to make the `PresentRequest` for the adapter.
- **Only the coordinator has the adapter** (INV-015). Any module can use the pure parts of the profile: the editor, the preview endpoint (`?profile=hat-e` only quantizes and never presents) and `pnpm render`.
- **`sleep()` always cuts PWR**, also when the sleep command fails. It rejects only if it also could not cut PWR. Thus the coordinator does not have a separate effect to cut PWR. `initialize()` only opens ports and does not touch the panel. `present()` does the panel init.
- **Types shared with `core`:** `RefreshPolicy`, `PresentRequest` and `DisplayCapabilities` are in `@magicdashboard/types`. Thus the coordinator (in `core`) uses them without a dependency on `display`.
- **`present` receives an object** (`{ mode: 'full', bytes }`), and the profile declares `capabilities` (`{ partial: false }`). Thus, to add partial refresh later is an additive change ([ADR-0017](0017-prepare-partial-refresh.md)).
- **Dithering:** pixels that are already (or almost) a palette color map directly, without error diffusion. Only images (logos, photos) and gradients use diffusion. Thus anti-aliased text does not get dots of color. The algorithm is a Strategy that you can replace.
- **Theme:** `Theme` gives semantic tokens (`fg`, `bg`, `muted`, `positive`, `negative`, `accent`, `warning`). Each profile maps them to its colors. In HAT E, all tokens are palette colors, and the widget test kit checks this.
- **LCD:** `encode` makes packed RGB888. The **adapter** converts it to the framebuffer format and writes it directly to `/dev/fb0` (fbdev emulation on KMS, without X or Chromium). It reads bpp and stride from `/sys/class/graphics/fb0/`. It turns off the console cursor and blanking. If the LCD resolution is not 800×480, it uses letterbox. On LCD and file, `sleep()` does nothing: the image stays on the screen **[PROPOSED]**.
- **Simulation in development:** the composition root can use `fileProfile` with a `refreshPolicy` of 180 s behind an explicit flag, to simulate the panel. This is the only permitted mix ([ADR-0005](0005-refresh-coordinator.md)). It depends on the LCD model (RFP §18.2, Phase 0). **Note (2026-12-06):** no LCD model is necessary any more ([ADR-0020](0020-e-ink-hat-e-is-the-mvp-display.md)). The flag is `simulateHatE` ([ADR-0018](0018-phase-1-implementation-defaults.md), rows "Configuration fields" and "HAT E refresh policy for `simulateHatE`"). It applies only the 180 s policy: the file adapter presents at once. No card adds a simulated refresh time (RFP §9.4) now: see the open questions of ADR-0020.
- The server composition root selects **one** `DisplayDevice` from the configuration and injects it into the coordinator.
- The **pure parts of the HAT E profile exist from Phase 1**: `refreshPolicy` (to test the coordinator with the real limits), the nominal palette, the theme and `toPalette` (for the quantized preview in the editor). `packNibbles` (the `encode`) is also pure and exists from Phase 1. In Phase 3, it is validated against the byte fixture from the driver (card 0.6), and the SPI adapter arrives.

## Consequences

- To add a new display, add a profile. Dashboards and widgets do not change (RFP §15.2.10).
- The coordinator tests run with the HAT E policy and a fake adapter.
- `measuredRgb` comes from Phase 0 ([ADR-0009](0009-e6-format-hat-e.md)). Until then, both fields use `nominalRgb`.
