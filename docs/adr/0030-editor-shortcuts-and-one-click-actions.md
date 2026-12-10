# ADR-0030 — Editor shortcuts and one-click actions

- **Status:** Proposed (2026-12-09). tano asked for fewer clicks in the editor. The designs below are proposals.
- **Date:** 2026-12-09
- **Related:** ADR-0005 (commands), ADR-0018 (rows "Editor device controls" and "Default binding"), ADR-0023 (no overlap on the panel), ADR-0029 (selection toolbar; this ADR answers a part of its first open question)

## Context

tano asked to reduce the clicks of the editor (2026-12-09). Before this ADR:

- To put a dashboard on the panel, the user went to the overview and clicked "Previous dashboard" or "Next dashboard" until the dashboard was active.
- A new dashboard needed a name before the click on "New dashboard".
- "Use real data" changed the bindings, then the user clicked "Save".
- Save, delete and duplicate needed a click. A keyboard move needed Space, an arrow, then Space (dnd-kit).
- The data of a widget was at the bottom of the inspector.
- The editor could not change the name of a dashboard.

## Decision

### Put a dashboard on the panel [Proposed]

- Each dashboard card of the overview that is not active has "Show on panel". The bar of the editor has "Show on panel", or the chip "On the panel" when the dashboard is active.
- With unsaved changes, the button of the editor is "Save and show": it saves, then sends the command. A failed save sends no command. An invalid form disables the button, as it disables Save.
- The editor sends the existing command `dashboard.activate` (AGENTS.md rule 8). The coordinator keeps the minimum time between refreshes: the panel shows the dashboard at its next refresh. Each command counts in the command budget of the editor (ADR-0018, row "Editor device controls").

### New dashboard [Proposed]

- The name is optional. An empty field gives "Dashboard N", where N is the number of dashboards plus one. The field shows that name as its placeholder.

### Use real data and save [Proposed]

- The button of the example-data banner is "Use real data and save". One click changes the bindings to the real providers (as before) and saves the dashboard with its other unsaved changes. An invalid form blocks the save, as it blocks Save.

### Keyboard shortcuts [Proposed]

- Ctrl+S / ⌘S saves, also from a text field.
- Delete or Backspace removes the selected widget. Ctrl+D / ⌘D makes a copy of it (the `duplicate` action of ADR-0029).
- An arrow key moves the selected widget by one cell (20 px). Shift and an arrow move it by 5 cells. Each key is one `move` and one history entry. A move that would cover a different widget on the panel does nothing (ADR-0023).
- The shortcuts (other than save) do nothing while the focus is in a text field, a select, a radio group, a menu or a list box, and the arrows do nothing during a drag.

### Data in the selection toolbar [Proposed]

- For a widget with data, the selection toolbar has "Data". It scrolls the inspector to the data section and puts the focus on its first field (the provider).

### Rename [Proposed]

- A click on the name of the dashboard in the bar of the editor changes it to a text field. Enter or a click outside keeps the new name. Escape keeps the old name.
- The new editor action `rename` is one history entry. The editor saves the name with the dashboard. An empty name or a name of more than 80 characters changes nothing.

## Consequences

- The user puts a dashboard on the panel with one click, from the overview or from the editor.
- Four buttons of the editor have "save" in their name. A test finds the Save button by its exact name.
- No change to the contracts of the server, the dashboards, the commands or the plugins.

## Open questions

- Escape to clear the selection, zoom, and multiple selection (ADR-0029).
- Should "Use real data" stay as an action without a save, for a user who wants to check the data first?
