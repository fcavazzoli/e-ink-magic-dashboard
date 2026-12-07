import { useId, useState } from 'react';

import type { ApiError } from '../api/api-client';
import { useApiClient } from '../api/api-context';
import { ApiErrorMessage } from '../api/resource-status';

/**
 * Deletes a dashboard (`DELETE /api/dashboards/:id`) after the user confirms it in place. The
 * server activates the next dashboard when the deleted one was active, and shows the welcome
 * dashboard again after the delete of the last one (ADR-0018, row "Delete the active dashboard";
 * card 1.27). The SSE event `dashboard.deleted` updates the lists of the editor.
 */
export function DeleteDashboard({ id, name, onDeleted }: { id: string; name: string; onDeleted?: () => void }) {
  const client = useApiClient();
  const questionId = useId();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await client.send('DELETE', `/api/dashboards/${encodeURIComponent(id)}`);
      setConfirming(false);
      onDeleted?.();
    } catch (caught) {
      setError(caught as ApiError);
    } finally {
      setBusy(false);
    }
  };

  if (!confirming) {
    return (
      <span className="delete-dashboard">
        <button type="button" className="danger" onClick={() => setConfirming(true)} aria-label={`Delete ${name}`}>
          Delete
        </button>
      </span>
    );
  }
  return (
    <span className="delete-dashboard delete-dashboard-confirm" role="group" aria-labelledby={questionId}>
      <span id={questionId}>Delete “{name}”? You cannot undo this.</span>
      <button type="button" className="danger primary" onClick={() => void remove()} disabled={busy}>
        {busy ? 'Deleting…' : 'Delete dashboard'}
      </button>
      <button type="button" onClick={() => setConfirming(false)} disabled={busy}>
        Cancel
      </button>
      {error === null ? null : <ApiErrorMessage error={error} />}
    </span>
  );
}
