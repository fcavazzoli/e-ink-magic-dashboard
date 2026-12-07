import { useEffect, useId, useState } from 'react';

import { ApiErrorMessage } from '../api/resource-status';
import { useDashboardEditor } from './editor-context';

/** Add a widget, undo, redo and save. Ctrl+Z / ⌘Z undoes, Ctrl+Shift+Z / ⌘⇧Z and Ctrl+Y redo (not in a text field). */
export function Toolbar() {
  const { state, actions, meta } = useDashboardEditor();
  const widgets = meta.registry.list();
  const [widgetType, setWidgetType] = useState(widgets[0]?.id ?? '');
  const selectId = useId();
  const blockedId = useId();
  const { dispatch } = actions;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      // A text field keeps its own undo.
      if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        dispatch({ type: event.shiftKey ? 'redo' : 'undo' });
      } else if (key === 'y') {
        event.preventDefault();
        dispatch({ type: 'redo' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dispatch]);

  const add = () => {
    const widget = meta.registry.get(widgetType);
    if (widget !== undefined) dispatch({ type: 'add', widget, providers: meta.providers });
  };

  return (
    <div className="toolbar" role="toolbar" aria-label="Dashboard">
      <label htmlFor={selectId}>Widget</label>
      <select id={selectId} value={widgetType} onChange={(event) => setWidgetType(event.target.value)}>
        {widgets.map((widget) => (
          <option key={widget.id} value={widget.id}>
            {widget.name.en}
          </option>
        ))}
      </select>
      <button type="button" onClick={add} disabled={!state.editable}>
        Add widget
      </button>
      <span className="toolbar-gap" />
      <button type="button" onClick={() => dispatch({ type: 'undo' })} disabled={!state.canUndo}>
        Undo
      </button>
      <button type="button" onClick={() => dispatch({ type: 'redo' })} disabled={!state.canRedo}>
        Redo
      </button>
      <button type="button" className="primary" onClick={() => void actions.save()} disabled={!state.dirty || state.save.status === 'saving' || state.invalidForm} aria-describedby={state.invalidForm ? blockedId : undefined}>
        {state.save.status === 'saving' ? 'Saving…' : 'Save'}
      </button>
      <span className="muted" role="status" aria-label="Save status">
        {state.dirty ? 'Unsaved changes' : 'Saved'}
      </span>
      {/* A live region that is always there, so a screen reader says the message when it shows. */}
      <span id={blockedId} className="form-blocked" aria-live="polite">
        {state.invalidForm ? 'Correct the value in the form before you save.' : null}
      </span>
      {state.save.status === 'error' ? <ApiErrorMessage error={state.save.error} /> : null}
    </div>
  );
}
