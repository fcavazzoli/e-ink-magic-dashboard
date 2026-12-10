import type { Dashboard } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';

import type { ApiError } from '../api/api-client';
import { useApiClient, useResource } from '../api/api-context';
import { ApiErrorMessage, ResourceStatus } from '../api/resource-status';
import type { DashboardsResponse } from '../api/types';
import { exampleDataCount } from '../canvas/document';
import { ActivateDashboard } from '../device/activate-dashboard';
import { DeleteDashboard } from './delete-dashboard';

/**
 * Makes an empty dashboard (`POST /api/dashboards`; the server gives the id) and opens it. The
 * name is optional: an empty field gives `fallbackName`, so one click makes a dashboard.
 */
function NewDashboardForm({ fallbackName }: { fallbackName: string }) {
  const client = useApiClient();
  const navigate = useNavigate();
  const nameId = useId();
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim() || fallbackName;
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
      <input id={nameId} name="name" maxLength={80} autoComplete="off" placeholder={fallbackName} />
      <button type="submit" className="primary" disabled={busy}>
        New dashboard
      </button>
      {error === null ? null : <ApiErrorMessage error={error} />}
    </form>
  );
}

const percent = (value: number, total: number) => `${String((value / total) * 100)}%`;

/**
 * A small map of the layout of a dashboard: one box for each widget, at its place on the 800 × 480
 * canvas. Decoration only (the card says the name and the count in text), so it is hidden from a
 * screen reader.
 */
function LayoutMap({ dashboard }: { dashboard: Dashboard }) {
  const { width, height } = dashboard.canvas;
  return (
    <div className="layout-map" aria-hidden="true">
      {dashboard.widgets.map((widget) => (
        <span
          key={widget.instanceId}
          className="layout-map-box"
          style={{ left: percent(widget.layout.x, width), top: percent(widget.layout.y, height), width: percent(widget.layout.w, width), height: percent(widget.layout.h, height) }}
        >
          {registry.get(widget.widgetType)?.name.en ?? widget.widgetType}
        </span>
      ))}
    </div>
  );
}

/** The dashboards in the order of the device, with the active one marked (card 1.29). */
export function DashboardList() {
  const dashboards = useResource<DashboardsResponse>('/api/dashboards');
  return (
    <section className="dashboards" aria-labelledby="dashboards-heading">
      <h2 id="dashboards-heading">Dashboards</h2>
      {dashboards.status === 'ok' ? (
        <ul className="dashboard-list">
          {dashboards.data.dashboards.map((dashboard) => {
            const active = dashboard.id === dashboards.data.activeDashboardId;
            return (
              <li key={dashboard.id} className={active ? 'dashboard-card dashboard-card-active' : 'dashboard-card'}>
                <LayoutMap dashboard={dashboard} />
                <div className="dashboard-card-body">
                  <span className="dashboard-list-name">
                    <Link to={`/dashboards/${encodeURIComponent(dashboard.id)}`}>{dashboard.name}</Link>
                    <span className="muted">
                      {' '}
                      {dashboard.widgets.length === 1 ? '1 widget' : `${dashboard.widgets.length} widgets`}
                      {active ? ' · active' : ''}
                    </span>
                  </span>
                  {exampleDataCount(dashboard.widgets) === 0 ? null : <span className="chip chip-warning">Example data</span>}
                  {active ? null : <ActivateDashboard id={dashboard.id} name={dashboard.name} />}
                  <DeleteDashboard id={dashboard.id} name={dashboard.name} />
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <ResourceStatus state={dashboards} />
      )}
      <NewDashboardForm fallbackName={`Dashboard ${String(dashboards.status === 'ok' ? dashboards.data.dashboards.length + 1 : 1)}`} />
    </section>
  );
}
