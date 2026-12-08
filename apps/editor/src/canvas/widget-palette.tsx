import { useDraggable } from '@dnd-kit/core';
import type { AnyWidget } from '@magicdashboard/sdk/widget';

import { paletteDragId, usePaletteDrag } from './canvas';
import { defaultSizeOf } from './document';
import { useDashboardEditor } from './editor-context';

/**
 * The widgets that the user can add [PROPOSED, ADR-0026], as the insert panel of a design tool:
 * drag a card onto the canvas (the drop puts the center of the widget under the pointer, on the
 * panel or beside it), or click it (or press Enter on it) to add the widget at the first free
 * place of the panel, or beside the frame when the panel is full.
 */
export function WidgetPalette() {
  const { meta } = useDashboardEditor();
  const widgets = meta.registry.list();
  return (
    <section className="palette" aria-labelledby="palette-title">
      <h2 id="palette-title">Widgets</h2>
      <p className="palette-hint muted">Drag onto the canvas, or click to add.</p>
      <ul>
        {widgets.map((widget) => (
          <li key={widget.id}>
            <PaletteCard widget={widget} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function PaletteCard({ widget }: { widget: AnyWidget }) {
  const { state, actions, meta } = useDashboardEditor();
  const dragged = usePaletteDrag() === widget.id;
  const { attributes, listeners, setNodeRef } = useDraggable({ id: paletteDragId(widget.id), disabled: !state.editable });
  // The keyboard adds with a click (Enter or Space on the button), not with a keyboard drag: a
  // keyboard user has no pointer to aim at a place.
  const pointerListeners = Object.fromEntries(Object.entries(listeners ?? {}).filter(([name]) => name !== 'onKeyDown'));
  const size = defaultSizeOf(widget);
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={dragged ? 'palette-card palette-card-dragged' : 'palette-card'}
      {...attributes}
      {...pointerListeners}
      aria-label={`Add ${widget.name.en}`}
      disabled={!state.editable}
      onClick={() => actions.dispatch({ type: 'add', widget, providers: meta.providers })}
    >
      <WidgetGlyph w={size.w} h={size.h} />
      <span className="palette-name">{widget.name.en}</span>
      <span className="palette-size">
        {size.w}×{size.h}
      </span>
    </button>
  );
}

/** A small mark of the shape of the widget: a box with its default aspect ratio. */
function WidgetGlyph({ w, h }: { w: number; h: number }) {
  const scale = Math.min(22 / w, 16 / h);
  return (
    <span className="palette-glyph" aria-hidden="true">
      <span style={{ width: Math.max(4, Math.round(w * scale)), height: Math.max(4, Math.round(h * scale)) }} />
    </span>
  );
}
