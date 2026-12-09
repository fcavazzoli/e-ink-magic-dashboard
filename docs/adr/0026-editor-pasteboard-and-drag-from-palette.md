# ADR-0026 — Editor pasteboard and drag from the widget palette

- **Status:** Proposed (2026-12-08). tano asked for the result. The bounds, the on-panel rule and the change of the layout contract below are proposals.
- **Date:** 2026-12-08
- **Related:** ADR-0005 (refresh coordinator), ADR-0023 (grid, no overlap), ADR-0024 (fine grid), INV-019

## Context

tano asked for these changes (2026-12-08):

- Add a widget with drag and drop. The select and the "Add widget" button of the toolbar were hard to use, and the button was disabled when the panel had no free place.
- The canvas shows a frame that marks the limits of the panel.
- The work area is larger than the frame, so the user can put widgets beside the panel and arrange them freely, as on the canvas of Figma.

Before this ADR, the canvas was the panel (800 × 480 px). A layout had to be fully on the panel, and the server rejected a box outside it.

## Decision

### One coordinate space [Proposed]

- The panel frame is the box (0, 0)–(800, 480). Layout coordinates do not change for a widget on the panel. Thus a saved dashboard stays valid, and no migration is necessary (INV-019).
- The pasteboard is the box (-800, -480)–(1600, 960): one panel width on the left and the right, and one panel height above and below (`PASTEBOARD` in `packages/types`).
- The layout schema accepts `x >= -800` and `y >= -480`. The write check of `packages/core` rejects a box that goes past the right or bottom edge of the pasteboard (problem `canvas`).

This widens the layout contract. A client that reads dashboards can now get a negative `x` or `y`, or a box past the panel.

### On the panel and off the panel [Proposed]

- A widget is **on the panel** when its box is fully inside the frame (`isOnPanel`).
- The renderer draws only the widgets on the panel. A box across the edge of the frame is not drawn at all, so the panel never shows a cut widget.
- The scheduler still gets the data of a widget off the panel, so the editor shows its real data.
- The coordinator ignores the data keys of a widget off the panel. New data of such a widget never starts an e-paper refresh (180 s rule, ADR-0005).

### Overlap [Proposed, keeps ADR-0023 on the panel]

- The no-overlap rule of ADR-0023 (accepted) applies between the boxes on the panel.
- Boxes off the panel can overlap. They are parked widgets, and the panel does not show them.
- A move that puts a box on the panel over a different box on the panel does nothing, as before.
- The grid of ADR-0024 (20 px) applies to the whole pasteboard.

### Editor [Proposed]

- The pasteboard is a scroll area of 2400 × 1440 px. It opens with the frame in the center. There is no zoom in this version.
- The frame shows the name of the dashboard and "Panel · 800 × 480" above it.
- A widget off the panel shows at 60 % opacity with a dashed outline and the badge "Not on the panel". The layers panel shows the tag "Off panel".
- The left side panel has the widget palette above the layers (since ADR-0029, the widgets are in the dock at the bottom of the canvas, with the same behavior). Each widget is a card:
  - Drag a card onto the pasteboard: the center of the new widget goes under the pointer, snapped to the grid. A drop on a place that is not free does nothing, and the preview shows it as blocked.
  - Click a card, or press Enter or Space on it: the widget goes to the first free place of the panel at its default size, else at its minimum size, else beside the frame (from x 840, then in rows under the frame). Thus "add" is never disabled because the panel is full.
- The toolbar keeps undo, redo and save.
- The server preview moves to the end of the inspector. It shows when a widget is selected and when no widget is selected.

## Consequences

- The user can keep widgets beside the panel and move them in and out of the frame.
- **Rollback risk.** A server before this ADR reads each stored dashboard with a schema that requires `x >= 0` and `y >= 0`. If one widget has a negative `x` or `y` (left of or above the frame), that server does not open the store, and it does not start. Before a rollback, move each widget left of or above the frame to the panel or to the right of it or below it, or restore a backup from before this ADR. A widget to the right of or below the frame does not stop the old server. But the old renderer draws a box that crosses the right or bottom edge of the panel, cut at the edge.
- The schema version of the dashboards does not change, because a dashboard from before this ADR is still valid. A version bump would stop the old server for each dashboard, and not only for one with a negative coordinate.
- A widget off the panel still uses provider quota.

## Open questions

- Zoom and pan with the keyboard or the trackpad, as in Figma.
- Is the pasteboard size enough, or must it grow with the widgets?
- Does the server reject an overlap on the panel (open question of ADR-0023)?
