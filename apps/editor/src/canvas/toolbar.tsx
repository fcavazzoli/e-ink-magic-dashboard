import { useEffect, useId } from 'react';

import { ApiErrorMessage } from '../api/resource-status';
import { useDashboardEditor } from './editor-context';

/** Undo, redo and save (the dock of the canvas adds a widget, ADR-0026 and ADR-0029). Ctrl+Z / ⌘Z undoes, Ctrl+Shift+Z / ⌘⇧Z and Ctrl+Y redo (not in a text field). */
export function Toolbar() {
  const { state, actions } = useDashboardEditor();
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

  return (
    <div className="toolbar" role="toolbar" aria-label="Dashboard">
      <span className="toolbar-gap" />
      <div className="toolbar-group">
        <button type="button" className="icon-button" onClick={() => dispatch({ type: 'undo' })} disabled={!state.canUndo} aria-label="Undo" title="Undo (⌘Z)">
          <UndoIcon />
        </button>
        <button type="button" className="icon-button" onClick={() => dispatch({ type: 'redo' })} disabled={!state.canRedo} aria-label="Redo" title="Redo (⌘⇧Z)">
          <UndoIcon flip />
        </button>
      </div>
      {/* A live region that is always there, so a screen reader says the message when it shows. */}
      <span id={blockedId} className="form-blocked" aria-live="polite">
        {state.invalidForm ? 'Correct the value in the form before you save.' : null}
      </span>
      {state.save.status === 'error' ? <ApiErrorMessage error={state.save.error} /> : null}
      <span className={state.dirty ? 'save-status save-status-dirty' : 'save-status'} role="status" aria-label="Save status">
        {state.dirty ? 'Unsaved changes' : 'Saved'}
      </span>
      <button type="button" className="primary" onClick={() => void actions.save()} disabled={!state.dirty || state.save.status === 'saving' || state.invalidForm} aria-describedby={state.invalidForm ? blockedId : undefined}>
        {state.save.status === 'saving' ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}

/** The icons of the toolbar: inline SVG (no icon font and no other origin, ADR-0011). */
function UndoIcon({ flip = false }: { flip?: boolean }) {
  return (
    <svg className={flip ? 'icon icon-flip' : 'icon'} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M5.5 4 2.5 7l3 3M3 7h6.5a3.5 3.5 0 0 1 0 7H7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}
