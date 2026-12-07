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
      <dt>Active dashboard</dt>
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
      <dd data-testid="display-state">{state}</dd>
      <dt>Next refresh</dt>
      <dd data-testid="next-refresh">
        <NextRefresh state={state} nextRefreshAt={nextRefreshAt} />
      </dd>
    </dl>
  );
}

export function Overview() {
  return (
    <section>
      <h1>Overview</h1>
      <ActiveDashboard />
      <DisplayState />
      <DeviceControls />
      <DeviceHealth />
      <DashboardList />
    </section>
  );
}
