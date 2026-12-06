import { useId, useState } from 'react';

import { MAX_LAYER, MIN_LAYER, type DraftInstance } from './document';
import { useDashboardEditor } from './editor-context';

/**
 * A number field that changes the document when the user leaves it or presses Enter: one
 * history entry for each value, not one for each key. While the user types, the field shows the
 * typed text; after each commit it shows the value of the document again. So a value that the
 * document clamps or rounds (or rejects) shows as the value that the layout really has, and a
 * value that changed in a different way (a drag, an undo) shows at once.
 */
function NumberField({ label, value, min, max, onCommit }: { label: string; value: number; min: number; max: number; onCommit: (value: number) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const next = Number(draft);
    if (draft.trim() !== '' && Number.isFinite(next) && next !== value) onCommit(next);
    setDraft(null);
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        value={draft ?? String(value)}
        min={min}
        max={max}
        step={1}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
        }}
      />
    </div>
  );
}

function InstanceFields({ instance }: { instance: DraftInstance }) {
  const { state, actions, meta } = useDashboardEditor();
  const widget = meta.widgetOf(instance.widgetType);
  const { layout, key } = instance;
  const { dispatch } = actions;
  return (
    <>
      <h2>{widget?.name.en ?? instance.widgetType}</h2>
      {/* While the server saves, the document cannot change (see `editable`). */}
      <fieldset className="fields" disabled={!state.editable}>
      <NumberField label="X" value={layout.x} min={0} max={800} onCommit={(x) => dispatch({ type: 'move', key, x, y: layout.y })} />
      <NumberField label="Y" value={layout.y} min={0} max={480} onCommit={(y) => dispatch({ type: 'move', key, x: layout.x, y })} />
      {widget === undefined ? null : (
        <>
          <NumberField label="Width" value={layout.w} min={widget.size.min.w} max={widget.size.max.w} onCommit={(w) => dispatch({ type: 'resize', key, widget, w, h: layout.h })} />
          <NumberField label="Height" value={layout.h} min={widget.size.min.h} max={widget.size.max.h} onCommit={(h) => dispatch({ type: 'resize', key, widget, w: layout.w, h })} />
        </>
      )}
      <NumberField label="Layer" value={layout.zIndex} min={MIN_LAYER} max={MAX_LAYER} onCommit={(zIndex) => dispatch({ type: 'layer', key, zIndex })} />
      <div className="field-buttons">
        <button type="button" onClick={() => dispatch({ type: 'layer', key, zIndex: layout.zIndex + 1 })} disabled={layout.zIndex >= MAX_LAYER}>
          Bring forward
        </button>
        <button type="button" onClick={() => dispatch({ type: 'layer', key, zIndex: layout.zIndex - 1 })} disabled={layout.zIndex <= MIN_LAYER}>
          Send backward
        </button>
        <button type="button" onClick={() => dispatch({ type: 'remove', key })}>
          Remove
        </button>
      </div>
      </fieldset>
    </>
  );
}

/** The layout fields of the selected widget. The configuration and query forms come with card 1.30. */
export function Inspector() {
  const { state } = useDashboardEditor();
  const instance = state.document.widgets.find((candidate) => candidate.key === state.selected);
  return (
    <aside className="inspector" aria-label="Selected widget">
      {instance === undefined ? <p className="muted">Select a widget on the canvas.</p> : <InstanceFields key={instance.key} instance={instance} />}
    </aside>
  );
}
