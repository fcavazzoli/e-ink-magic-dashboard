# ADR-0015 — `types`, `fonts` and `plugin-testing` packages, and dependency table

- **Status:** Accepted (tano, 2026-12-04)
- **Date:** 2026-12-04
- **Related:** [architecture §4–§5](../architecture.md#4-repo-structure); [ADR-0001](0001-monorepo-turborepo.md), [ADR-0011](0011-widgets-and-providers-as-plugins.md), [ADR-0012](0012-display-profile.md); AGENTS.md "How to write code"

## Context

The design review of 2026-12-04 found that it was not possible to build the dependency table of architecture §4:

- `Theme` was in `display`, but `sdk/widget` (the `theme` prop of the widget) and `renderer` need it. `sdk` could depend only on `capabilities`, and `display` only on `core`: no package was visible to all of them.
- `renderer` produces `Frame` and `display` consumes it, with no common package.
- `sdk/testing` needs the renderer for the golden images, and the renderer depends on `sdk`: a cycle.
- The font registry was in `renderer`, which has Satori and a native rasterizer. The editor imported it for the fonts and pulled native code into the browser.
- `core` had to validate unknown widgets and `renderer` had to draw them, but neither of them could import `widgets`.

## Decision

- **`packages/types`** (`@magicdashboard/types`, depends only on `zod`): pure types and small schemas that all packages use. `Frame`, `IndexedFrame`, `Rgb`, `Rect`, `Tile`, `PaletteEntry`, `Theme`, `Ctx`, `SlotState`, `ImageRef`, `SnapshotKey`, `Snapshot`, ids, `Dashboard`/`WidgetInstance`/`Binding`, `Clock`, `Command`, `RedactedCommand`, `DomainEvent`. No logic, except the schemas. tano chose the name (we rejected `contracts`, `kernel` and `shared`).
- **npm scope `@magicdashboard`** for all packages (tano, 2026-12-04; it replaces the temporary `@eink`).
- **`packages/fonts`**: subset font files, licenses and metadata. No runtime code. The renderer, the editor (`@font-face`) and the kit use it ([ADR-0016](0016-fonts-and-themes.md)).
- **`packages/plugin-testing`**: the test kit for widgets and providers (previously `sdk/testing`). It depends on `sdk`, `renderer`, the pure entry of `display`, and `fonts`. It breaks the cycle.
- **`sdk/manifest`**: an entry with no runtime (`defineProviderManifest`, `apiKey`, `bearer`) for the provider `manifest.ts` files, which the editor imports.
- **`display` with two entries**: `.` (pure) and `./adapters` (server only) ([ADR-0012](0012-display-profile.md)).
- **Injected registries:** `core` and `renderer` receive a `WidgetRegistry` (type from `sdk/widget`). The server composition root and the editor make it with `@magicdashboard/widgets`.
- The current dependency table is the one in [architecture §4](../architecture.md#permitted-dependencies). ESLint (`eslint-plugin-boundaries`) enforces it.

## Consequences

- The package graph has no cycles: `types` → `capabilities` → `sdk` → `renderer` → `plugin-testing`. `display` and `fonts` depend on `types` or on nothing.
- A change in `types` tests the full monorepo again (Turborepo). This is intentional: these are the contracts. Changes must be additive only, as in `capabilities`.
- `core` contains the domain logic (validation with the registry, command dispatcher, coordinator), with no shared types.

## Open questions

- None.
