import { useEffect } from 'react';
import { useBlocker } from 'react-router';

import { useDashboardEditor } from './editor-context';

/**
 * Keeps the unsaved changes of the editor [PROPOSED, ADR-0018, row "Unsaved changes"]: while the
 * document is dirty, a navigation in the editor (a link, the back button) stops and asks the
 * user, and the browser asks before it closes or reloads the page (`beforeunload`).
 */
export function UnsavedChangesGuard() {
  const { state } = useDashboardEditor();
  const { dirty } = state;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  if (blocker.state !== 'blocked') return null;
  return (
    <div className="unsaved-changes" role="alertdialog" aria-label="Unsaved changes" aria-describedby="unsaved-changes-text">
      <p id="unsaved-changes-text">This dashboard has unsaved changes. If you leave, the changes are lost.</p>
      <button type="button" className="primary" onClick={() => blocker.reset()}>
        Stay
      </button>
      <button type="button" onClick={() => blocker.proceed()}>
        Leave without saving
      </button>
    </div>
  );
}
