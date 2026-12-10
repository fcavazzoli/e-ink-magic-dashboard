# ADR-0029 — Editor selection toolbar and canvas dock

- **Status:** Proposed (2026-12-09). tano asked for the change. The designs below are proposals.
- **Date:** 2026-12-09
- **Related:** ADR-0018 (row "Editor design picker"), ADR-0023 (no overlap on the panel), ADR-0024 (grid), ADR-0026 (pasteboard and widget palette)

## Context

tano asked for the UX of a design tool (Figma, FigJam) when the user selects a widget (2026-12-09). The inspector on the right stays. Before this ADR, a selected widget showed only its resize handles and its size. Each setting and each action (for example "Remove") was only in the inspector.

tano selected two changes for this version:

- A floating toolbar above the selected widget.
- A dock at the bottom of the canvas, with the tools and the widgets. It replaces the widget palette of the left side panel (ADR-0026).

Keyboard shortcuts (other than V and H), zoom and multiple selection are not in this version.

## Decision

### Selection toolbar [Proposed]

- A dark bar shows above the box of the selected widget, centered on it. When the box is near the top of the pasteboard, the bar shows under the box. The bar does not show during a drag, and it does not show with the hand tool.
- The bar has, from left to right:
  - The name of the widget.
  - Each field of the configuration with `picker: 'preview'` (for example the layout and the border): a button with the title and the value. The button opens a menu with a small drawing of the widget in each value, with the data of the canvas (the same drawing as the design picker of the inspector).
  - Each other field of the first level of the configuration with 2 to 6 text values (for example "Headlines per feed" of the news widget): a select. The names of the values come from `optionLabels` when the field has them.
  - Each switch field of the first level of the configuration (for example "Show date" of the clock): a toggle button with the title of the field. A filled box with a check mark shows that the switch is on. The description of the field is the tooltip. (Added 2026-12-09, from the open question below.)
  - Duplicate, Delete, and "All settings" (it scrolls the inspector to the configuration).
- The bar is a shortcut. The inspector keeps all the fields. A change in the bar is the same `config` change as in the inspector: one history entry.
- A press outside the bar or Escape closes an open menu.

### Duplicate [Proposed]

- A new editor action `duplicate` adds a copy of the widget: the same widget, size, configuration and bindings, with a new temporary key, on a layer above all the other widgets. The copy is selected.
- The place of the copy: right of the widget, else under it, when that place is free on the panel. Else the first free place on the panel with the same size. Else beside the frame (as an "add", ADR-0026).
- A duplicate is one history entry. A duplicate never covers a different widget on the panel (ADR-0023).

### Canvas dock [Proposed]

- A bar floats at the bottom center of the canvas.
- On the left, the tools:
  - **Select** (V): select, move and resize the widgets, as before.
  - **Hand** (H): a drag moves the view of the canvas. The hand never changes the document: a layer over the canvas takes the pointer, so the widgets under it do not get it.
  - V and H do nothing while the focus is in a text field or a select.
- On the right, one button for each widget, with the shape of its default size and its name. The button keeps the behavior of a palette card (ADR-0026): a drag onto the canvas adds the widget under the pointer, and a click (or Enter) adds it at the first free place.
- The left side panel keeps only the layers.

## Consequences

- The user changes the look of a widget, duplicates it and deletes it without the inspector.
- The widget list is horizontal. With many widgets, the list scrolls inside the dock.
- The toolbar is inside the scroll area of the canvas. When the box is near the right edge of the view, a part of the toolbar can be outside the view until the user scrolls.
- No change to the contracts of the server, the dashboards or the plugins.

## Open questions

- Keyboard shortcuts for the selection: Delete, Cmd+D and the arrows are in ADR-0030 [Proposed]. Escape, zoom and multiple selection are open.
- ~~Should the toolbar show the switch fields (for example "Show outlet") as toggle buttons?~~ Yes (2026-12-09): tano could not find "Show date" of the clock in the inspector.
