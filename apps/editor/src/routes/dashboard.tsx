import type { Dashboard } from '@magicdashboard/types';
import { useParams } from 'react-router';

import { useResource } from '../api/api-context';
import { ResourceStatus } from '../api/resource-status';

/** One dashboard. The canvas and the widget forms come with the next editor cards (1.29, 1.30). */
export function DashboardRoute() {
  const { id = '' } = useParams();
  const dashboard = useResource<Dashboard>(`/api/dashboards/${encodeURIComponent(id)}`);
  if (dashboard.status !== 'ok') {
    return (
      <section>
        <h1>Dashboard</h1>
        <ResourceStatus state={dashboard} />
      </section>
    );
  }
  return (
    <section>
      <h1>{dashboard.data.name}</h1>
      <dl className="facts">
        <dt>Widgets</dt>
        <dd>{dashboard.data.widgets.length}</dd>
        <dt>Last change</dt>
        <dd>{dashboard.data.updatedAt}</dd>
      </dl>
    </section>
  );
}
