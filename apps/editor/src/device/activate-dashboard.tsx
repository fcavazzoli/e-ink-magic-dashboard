import { useState } from 'react';

import { ApiError } from '../api/api-client';
import { useApiClient, useCommandBudget } from '../api/api-context';
import { ApiErrorMessage } from '../api/resource-status';

/**
 * Puts one dashboard on the panel in one click: it sends the command `dashboard.activate`
 * (AGENTS.md rule 8: the editor sends a command and never does the action). The coordinator keeps
 * the minimum time between refreshes, so the panel shows the dashboard at its next refresh. The
 * SSE event `dashboard.activated` updates the lists, so the button goes away after the command.
 *
 * `before`: a step before the command, for example the save of the editor ("Save and show"). The
 * command is not sent when it gives `false`. `label`: the text of the button.
 */
export function ActivateDashboard({ id, name, label = 'Show on panel', before, disabled = false }: { id: string; name: string; label?: string; before?: () => Promise<boolean>; disabled?: boolean }) {
  const client = useApiClient();
  const { available, budget } = useCommandBudget();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const activate = async () => {
    setBusy(true);
    setError(null);
    try {
      if (before !== undefined && !(await before())) return;
      // The budget keeps the editor under the API rate limit (`command-budget.ts`).
      if (!budget.take()) return;
      await client.send('POST', '/api/commands', { type: 'dashboard.activate', id });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught : new ApiError(0, 'unknown', 'The editor could not read the answer of the server.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="activate-dashboard">
      <button type="button" onClick={() => void activate()} disabled={busy || disabled || !available} aria-label={`${label}: ${name}`} title="The panel shows it at its next refresh">
        {busy ? 'Sending…' : label}
      </button>
      {error === null ? null : <ApiErrorMessage error={error} />}
    </span>
  );
}
