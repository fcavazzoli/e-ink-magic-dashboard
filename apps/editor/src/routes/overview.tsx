import { Link } from 'react-router';

import { useResource } from '../api/api-context';
import { ResourceStatus } from '../api/resource-status';
import type { DashboardsResponse, DisplayStateResponse } from '../api/types';
import { DeviceControls } from '../device/device-controls';
import { DeviceHealth } from '../device/device-health';
import { NextRefresh } from '../device/next-refresh';
import { DashboardList } from './dashboards';

function ActiveDashboard() {
  const dashboards = useResource<DashboardsResponse>('/api/dashboards');
  if (dashboards.status !== 'ok') return <ResourceStatus state={dashboards} />;
  const { activeDashboardId } = dashboards.data;
  const active = dashboards.data.dashboards.find((dashboard) => dashboard.id === activeDashboardId);
  return (
    <dl className="facts">
      <dt>On the panel</dt>
      <dd data-testid="active-dashboard">{active === undefined ? 'None' : <Link to={`/dashboards/${encodeURIComponent(active.id)}`}>{active.name}</Link>}</dd>
      <dt>Dashboards</dt>
      <dd>{dashboards.data.dashboards.length}</dd>
    </dl>
  );
}

function DisplayState() {
  const display = useResource<DisplayStateResponse>('/api/display/state');
  if (display.status !== 'ok') return <ResourceStatus state={display} />;
  const { state, nextRefreshAt } = display.data;
  return (
    <dl className="facts">
      <dt>Display</dt>
      <dd data-testid="display-state">
        <span className="state-pill">{state}</span>
      </dd>
      <dt>Next refresh</dt>
      <dd data-testid="next-refresh">
        <NextRefresh state={state} nextRefreshAt={nextRefreshAt} />
      </dd>
    </dl>
  );
}

/** The device: what the panel shows now, the next refresh and the commands of the buttons. */
function DeviceCard() {
  return (
    <section className="device-card" aria-labelledby="device-heading">
      <h2 id="device-heading">Device</h2>
      <ActiveDashboard />
      <DisplayState />
      <DeviceControls />
    </section>
  );
}

export function Overview() {
  return (
    <section className="page">
      <header className="page-head">
        <h1>Overview</h1>
        <p className="muted">Your dashboards, and the e-paper display that shows them.</p>
      </header>
      <div className="overview-grid">
        <DashboardList />
        <DeviceCard />
      </div>
      <DeviceHealth />
    </section>
  );
}
