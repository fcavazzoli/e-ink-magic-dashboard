import type { Dashboard } from '@magicdashboard/types';
import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';

import type { ApiError } from '../api/api-client';
import { useApiClient, useResource } from '../api/api-context';
import { ApiErrorMessage, ResourceStatus } from '../api/resource-status';
import type { DashboardsResponse } from '../api/types';
import { exampleDataCount } from '../canvas/document';
import { DeleteDashboard } from './delete-dashboard';

/** Makes an empty dashboard (`POST /api/dashboards`; the server gives the id) and opens it. */
function NewDashboardForm() {
  const client = useApiClient();
  const navigate = useNavigate();
  const nameId = useId();
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (name === '') return;
    setBusy(true);
    try {
      const created = await client.send<Dashboard>('POST', '/api/dashboards', { name, canvas: { width: 800, height: 480, background: 'bg' }, widgets: [] });
      await navigate(`/dashboards/${encodeURIComponent(created.id)}`);
    } catch (caught) {
      setError(caught as ApiError);
      setBusy(false);
    }
  };

  return (
    <form className="new-dashboard" onSubmit={(event) => void onSubmit(event)}>
      <label htmlFor={nameId}>Name</label>
      <input id={nameId} name="name" required maxLength={80} autoComplete="off" />
      <button type="submit" disabled={busy}>
        New dashboard
      </button>
      {error === null ? null : <ApiErrorMessage error={error} />}
    </form>
  );
}

/** The dashboards in the order of the device, with the active one marked (card 1.29). */
export function DashboardList() {
  const dashboards = useResource<DashboardsResponse>('/api/dashboards');
  return (
    <section aria-labelledby="dashboards-heading">
      <h2 id="dashboards-heading">Dashboards</h2>
      {dashboards.status === 'ok' ? (
        <ul className="dashboard-list">
          {dashboards.data.dashboards.map((dashboard) => (
            <li key={dashboard.id}>
              <span className="dashboard-list-name">
                <Link to={`/dashboards/${encodeURIComponent(dashboard.id)}`}>{dashboard.name}</Link>
                <span className="muted">
                  {' '}
                  {dashboard.widgets.length === 1 ? '1 widget' : `${dashboard.widgets.length} widgets`}
                  {dashboard.id === dashboards.data.activeDashboardId ? ' · active' : ''}
                </span>
                {exampleDataCount(dashboard.widgets) === 0 ? null : <span className="chip chip-warning">Example data</span>}
              </span>
              <DeleteDashboard id={dashboard.id} name={dashboard.name} />
            </li>
          ))}
        </ul>
      ) : (
        <ResourceStatus state={dashboards} />
      )}
      <NewDashboardForm />
    </section>
  );
}
