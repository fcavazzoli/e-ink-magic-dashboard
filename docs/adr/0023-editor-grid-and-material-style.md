# ADR-0023 — Editor: a grid for the layout and a workspace style

- **Status:** Partly accepted. Accepted (tano, 2026-12-07): the canvas is a grid, a widget has a fixed size in whole cells, a widget cannot move freely, two widgets cannot overlap. Proposed: the cell size, the place where the rules apply, the workspace style of the editor (it replaces the Material style, at the request of tano, 2026-12-07), and the panel tiles.
- **Date:** 2026-12-07
- **Update (2026-12-07):** [ADR-0024](0024-widget-layouts-frames-and-fine-grid.md) proposes 20 px cells (40 × 24) in place of the 80 px cells, a dot grid in place of the hairlines, resize from each side, and border styles in place of the fixed rule. The accepted rules of this ADR do not change.
- **Related:** RFP §18.14 (pending decision 14, composition), ADR-0011 (strict CSP), ADR-0018 (rows "Drag and resize", "Default binding"), cards 1.29, 1.30

## Context

Before this ADR, the user could put a widget at any pixel and give it any size. Two widgets could overlap, and a layer number (`zIndex`) decided which one showed on top. tano asked for these changes (2026-12-07):

- The dashboard is a grid. Widgets cannot move freely or overlap. The grid sets fixed sizes.
- The editor UI looks modern, in the style of Material UI.

Later on the same day, tano asked for a different style: the editor looks like a design tool (Figma, Excalidraw), the grid looks like the grid of Figma, and the dashboard on the e-ink panel looks clean. The section "Workspace style" replaces the section "Material style".

## Decision

### Grid [Accepted; the values are Proposed]

- The 800 × 480 canvas has 10 columns × 6 rows of 80 × 80 px cells [PROPOSED]. 80 px divides 800 and 480, and the size limits of all the widgets fit it: the minimum of 160 × 90 px is 2 × 2 cells, and the default of 320 × 160 px is 4 × 2 cells.
- A box starts on a cell and has a whole number of cells. The spans of a widget go from the fewest cells that hold `size.min` to the most cells that stay inside `size.max` and the canvas.
- Two boxes never overlap. A move or a resize that would cover a different box does nothing: there is no history entry, and the drag shows the box as blocked (a dashed red outline).

  **Update (2026-12-08):** [ADR-0026](0026-editor-pasteboard-and-drag-from-palette.md) (Proposed) adds a pasteboard around the panel. This rule then applies only between boxes on the panel. Boxes off the panel can overlap.
- A new widget goes to the first free place, row by row from the top left, with its default size. If there is no free place for the default size, it gets its minimum size. If there is no free place for the minimum size either, the editor does not add it and tells the user.
- The rules are in the pure functions of `apps/editor/src/canvas/document.ts`. A pointer drag, a keyboard drag (an arrow key moves one cell) and a typed value in the inspector all go through them. The inspector shows the place and the size in cells (column, row, width, height).
- The layer controls are removed, because boxes cannot overlap. The editor still writes `zIndex`, so the dashboard schema does not change, and no migration is necessary (INV-019).
- The server does not check the grid [PROPOSED]. A client of the API can still save a box that is not on the grid, or two boxes that overlap. The editor shows a saved dashboard as it is, and it does not mark it as changed. The first move or resize of a box puts it on the grid.
- The example dashboard of `pnpm dev:server` (`apps/server/scripts/examples/price.json`) is on the grid.

### Workspace style [Proposed]

This section replaces the Material style of the first version of this ADR.

- The editor uses the layout of a design tool, in plain CSS (`apps/editor/src/styles.css`):
  - A slim top bar with the name of the editor, the navigation and the connection status.
  - The dashboard editor fills the window. It has a bar with the name of the dashboard, the add control, undo, redo and save. Under the bar, there are three columns: the layers panel (the widgets of the dashboard as a list), the stage, and the properties panel (the inspector). Each column scrolls by itself.
  - The stage is a gray workspace with a light dot grid. The 800 × 480 canvas is in the middle of the stage at 1:1, with its name and its size above it, as the frame label of Figma. The server preview is under the canvas.
  - The grid of the canvas is a set of hairlines at each 80 px cell, over the canvas and over the widgets, as the layout grid of Figma. The hairlines are faint at rest. During a drag, they are blue.
  - The selected widget has a blue outline, square handles at its corners and a label with its size in pixels under it. The handle in the bottom-right corner is the resize control. The other handles are decoration only.
  - The overview shows the dashboards as cards. Each card has a small map of the layout of its dashboard, with one box for each widget. A card next to the list shows the device: the active dashboard, the display state, the next refresh and the commands. The health tables are under them.
- The colors are neutral gray and white with hairline borders. The only strong color is the blue of the selection (`#0d99ff`). The buttons and the links use a darker blue (`#0a6cc2`) so that white text on them has enough contrast. The mark of the editor shows the six colors of the Spectra 6 panel.
- The editor does not use a UI library. A library that adds `<style>` elements at run time needs a change of the production CSP of the editor (ADR-0011, `EDITOR_CSP` in `apps/server/src/api/editor-files.ts`), and a new dependency needs a review by the maintainer.
- The text font of the editor is Inter of `packages/fonts`, which the editor already loads for the widgets (weights 400 and 700). No font or icon comes from a different origin (`default-src 'self'`). The icons are inline SVG.
- There is no zoom and no pan: the canvas stays at 1:1, because the drag deltas of dnd-kit and the grid rules of `document.ts` use pixels of the canvas.

### Panel tiles [Proposed]

The widgets `price`, `clock` and `weather` use the same tile layout, so that a dashboard on the panel looks clean and the tiles of one row line up:

- The tile chrome is the padding, the gap under the rule and the label. It has its full size at the default tile size of 320 × 160 px: a padding of 16 px and a label of 16 px. A smaller tile gets a smaller chrome (a padding of at least 8 px, a label of at least 12 px). A larger tile does not get a larger chrome. Thus the rules and the labels of the tiles in one row are at the same height, also when the tiles have different sizes. Only the content (the price, the time, the temperature) grows with the tile.
- A rule of 2 px in the `fg` color of the theme is on top of the tile. It is a solid color, so the HAT (E) panel shows it with no dithering.
- Under the rule, the label of the tile is in the display font and in `fg`: the symbol (`price`), the weekday (`clock`), or the name of the place (`weather`, when the user sets one).
- The content starts at the top left of the tile. The `clock` widget is no longer centered.
- The `welcome` and `device-status` widgets do not change: they are full-screen tiles of the system.

These changes change only the drawing of the widgets. The configuration and the data of the widgets do not change, so the widget versions stay at 1 and no migration is necessary. The golden images are made again with `pnpm golden:update`.

## Consequences

- The user cannot make a layout with overlapping widgets in the editor.
- A layout can only use whole cells of 80 px. A widget that needs a size between two cells gets the larger one.
- The E2E tests and the unit tests use cells, not pixels.
- A window narrower than 1180 px hides the layers panel. A window narrower than 900 px shows the properties panel under the stage, and the page scrolls.

## Open questions

- Does the editor need zoom and pan on the stage? Then the drag deltas must be divided by the zoom, and the E2E tests that drag by pixels must change.
- Does the server also reject an overlap or a box that is not on the grid? That is a change of the API contract and needs a migration of the saved dashboards.
