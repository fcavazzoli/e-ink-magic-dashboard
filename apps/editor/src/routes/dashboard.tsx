import { registry } from '@magicdashboard/widgets';
import type { Dashboard } from '@magicdashboard/types';
import { useState } from 'react';
import { useParams } from 'react-router';

import { useResource } from '../api/api-context';
import { ResourceStatus } from '../api/resource-status';
import { browserRenderContext } from '../clock';
import { Canvas } from '../canvas/canvas';
import { DashboardEditorProvider } from '../canvas/editor-context';
import { Inspector } from '../canvas/inspector';
import { Toolbar } from '../canvas/toolbar';
import { UnsavedChangesGuard } from '../canvas/unsaved-changes';
import { PreviewPanel } from '../preview/preview-panel';
import type { ProvidersResponse } from '../providers/provider-options';

/**
 * One dashboard in the editor (card 1.29): the toolbar, the canvas, the fields of the selected
 * widget and the server preview (card 1.32). The editor reads the dashboard one time: a later
 * `dashboard.changed` (also the one of its own save) does not replace the document that the user
 * edits.
 */
function DashboardEditor({ dashboard }: { dashboard: Dashboard }) {
  // One render context for the editor session: the canvas does not draw again each minute.
  const [ctx] = useState(browserRenderContext);
  // The providers that the server has installed, for the provider selector of each slot (card 1.31).
  const providers = useResource<ProvidersResponse>('/api/providers');
  return (
    <DashboardEditorProvider
      dashboard={dashboard}
      registry={registry}
      ctx={ctx}
      providers={providers.status === 'ok' ? providers.data.providers : null}
      providersError={providers.status === 'error'}
    >
      <Toolbar />
      <UnsavedChangesGuard />
      <div className="editor-body">
        <Canvas />
        <Inspector />
      </div>
      <PreviewPanel />
    </DashboardEditorProvider>
  );
}

export function DashboardRoute() {
  const { id = '' } = useParams();
  const dashboard = useResource<Dashboard>(`/api/dashboards/${encodeURIComponent(id)}`);
  // The first fresh response of this route starts the editor; later responses do not reset it.
  // A stale response (the server changed the dashboard since the store got it) never starts the
  // editor: a save from that old copy would overwrite the newer changes.
  const [loaded, setLoaded] = useState<Dashboard | null>(null);
  const fresh = dashboard.status === 'ok' && dashboard.stale !== true ? dashboard.data : null;
  if (fresh !== null && (loaded === null || loaded.id !== fresh.id)) setLoaded(fresh);
  const shown = loaded !== null && loaded.id === id ? loaded : null;
  if (shown === null) {
    return (
      <section>
        <h1>Dashboard</h1>
        {dashboard.status === 'ok' ? null : <ResourceStatus state={dashboard} />}
      </section>
    );
  }
  return (
    <section>
      <h1>{shown.name}</h1>
      <DashboardEditor key={shown.id} dashboard={shown} />
    </section>
  );
}
