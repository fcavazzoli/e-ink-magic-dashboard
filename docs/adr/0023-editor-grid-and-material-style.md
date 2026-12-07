# ADR-0023 — Editor: a grid for the layout and a Material style

- **Status:** Partly accepted. Accepted (tano, 2026-12-07): the canvas is a grid, a widget has a fixed size in whole cells, a widget cannot move freely, two widgets cannot overlap, and the editor has a modern Material style. Proposed: the cell size, the place where the rules apply, and a Material style made with CSS and not with the MUI library.
- **Date:** 2026-12-07
- **Related:** RFP §18.14 (pending decision 14, composition), ADR-0011 (strict CSP), ADR-0018 (rows "Drag and resize", "Default binding"), cards 1.29, 1.30

## Context

Before this ADR, the user could put a widget at any pixel and give it any size. Two widgets could overlap, and a layer number (`zIndex`) decided which one showed on top. tano asked for these changes (2026-12-07):

- The dashboard is a grid. Widgets cannot move freely or overlap. The grid sets fixed sizes.
- The editor UI looks modern, in the style of Material UI.

## Decision

### Grid [Accepted; the values are Proposed]

- The 800 × 480 canvas has 10 columns × 6 rows of 80 × 80 px cells [PROPOSED]. 80 px divides 800 and 480, and the size limits of all the widgets fit it: the minimum of 160 × 90 px is 2 × 2 cells, and the default of 320 × 160 px is 4 × 2 cells.
- A box starts on a cell and has a whole number of cells. The spans of a widget go from the fewest cells that hold `size.min` to the most cells that stay inside `size.max` and the canvas.
- Two boxes never overlap. A move or a resize that would cover a different box does nothing: there is no history entry, and the drag shows the box as blocked (a dashed red outline).
- A new widget goes to the first free place, row by row from the top left, with its default size. If there is no free place for the default size, it gets its minimum size. If there is no free place for the minimum size either, the editor does not add it and tells the user.
- The rules are in the pure functions of `apps/editor/src/canvas/document.ts`. A pointer drag, a keyboard drag (an arrow key moves one cell) and a typed value in the inspector all go through them. The inspector shows the place and the size in cells (column, row, width, height).
- The layer controls are removed, because boxes cannot overlap. The editor still writes `zIndex`, so the dashboard schema does not change, and no migration is necessary (INV-019).
- The server does not check the grid [PROPOSED]. A client of the API can still save a box that is not on the grid, or two boxes that overlap. The editor shows a saved dashboard as it is, and it does not mark it as changed. The first move or resize of a box puts it on the grid.
- The example dashboard of `pnpm dev:server` (`apps/server/scripts/examples/price.json`) is on the grid.

### Material style [Proposed]

- The editor uses Material Design in plain CSS (`apps/editor/src/styles.css`): the default light palette of MUI (primary `#1976d2`, error `#d32f2f`, warning `#ed6c02`, success `#2e7d32`, from the MUI palette documentation), a 4 px shape, elevation shadows, an app bar, cards, outlined and contained buttons, outlined fields, tables, chips and alerts.
- The editor does not use the MUI library (`@mui/material`) [PROPOSED]. MUI uses Emotion, which adds `<style>` elements at run time. The production CSP of the editor (ADR-0011, `EDITOR_CSP` in `apps/server/src/api/editor-files.ts`) has no `'unsafe-inline'` and no nonce for styles, so the browser would block those styles. Also, a new UI library is a dependency that the maintainer must review. These reasons come from the policy, not from a test with MUI.
- The text font of the editor is Inter of `packages/fonts`, which the editor already loads for the widgets. No font or icon comes from a different origin (`default-src 'self'`).

## Consequences

- The user cannot make a layout with overlapping widgets in the editor.
- A layout can only use whole cells of 80 px. A widget that needs a size between two cells gets the larger one.
- The E2E tests and the unit tests use cells, not pixels.

## Open questions

- Do we use the real MUI library? Then the CSP must change (a nonce for styles, or `'unsafe-inline'` for styles) and the threat model must say so, and the maintainer must review the dependency.
- Does the server also reject an overlap or a box that is not on the grid? That is a change of the API contract and needs a migration of the saved dashboards.
