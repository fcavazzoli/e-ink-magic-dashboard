import { registry } from '@magicdashboard/widgets';
import type { Dashboard } from '@magicdashboard/types';
import { useCallback, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';

import { useRecheck, useRequestAgain, useResource } from '../api/api-context';
import { isTransient } from '../api/recheck';
import { ResourceStatus } from '../api/resource-status';
import type { DashboardsResponse } from '../api/types';
import { browserRenderContext } from '../clock';
import { Canvas, EditorDragProvider } from '../canvas/canvas';
import { serverDataOf, waitsForServer, type DashboardDataResponse } from '../canvas/data-states';
import { MAX_NAME_LENGTH } from '../canvas/document';
import { DashboardEditorProvider, useDashboardEditor } from '../canvas/editor-context';
import { ExampleDataBanner } from '../canvas/example-data-banner';
import { Inspector } from '../canvas/inspector';
import { CanvasDock } from '../canvas/canvas-dock';
import { LayersPanel } from '../canvas/layers-panel';
import { Toolbar } from '../canvas/toolbar';
import { ActivateDashboard } from '../device/activate-dashboard';
import { UnsavedChangesGuard } from '../canvas/unsaved-changes';
import type { ProvidersResponse } from '../providers/provider-options';

/**
 * Requests the data states again while a saved binding of the active dashboard is `loading` on
 * the server: the server tells no event when the first request of a key fails (card 1.33).
 */
function DataRecheck({ path, answer, failed }: { path: string; answer: unknown; failed: boolean }) {
  const { state } = useDashboardEditor();
  // A request that failed with an error that can go away (no response, 429, 5xx) is requested
  // again in the same way. A 404 (for example a dashboard that a different client deleted) is not.
  useRecheck(path, failed || waitsForServer(state.dataViews.values()), answer);
  return null;
}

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
  // The data states of the saved instances (card 1.33), requested again after each
  // `snapshot.updated` or `snapshot.stale` (coalesced) and each change of the dashboard.
  const dataPath = `/api/dashboards/${encodeURIComponent(dashboard.id)}/data`;
  const data = useResource<DashboardDataResponse>(dataPath);
  // The old answer stays while a new one loads (`stale`); after an error the canvas uses the local states.
  const answer = data.status === 'ok' ? data.data : null;
  const server = useMemo(() => serverDataOf(answer), [answer]);
  // After a save, the answer of the server is for the old bindings: request it again at once. The
  // `dashboard.changed` message of the SSE stream does the same, but a stream that connects late
  // (a slow Pi) misses it, and then the canvas showed "Loading…" until a reload.
  const requestAgain = useRequestAgain();
  const onSaved = useCallback(() => requestAgain(dataPath), [requestAgain, dataPath]);
  return (
    <DashboardEditorProvider
      dashboard={dashboard}
      registry={registry}
      ctx={ctx}
      providers={providers.status === 'ok' ? providers.data.providers : null}
      providersError={providers.status === 'error'}
      server={server}
      onSaved={onSaved}
    >
      <DataRecheck path={dataPath} answer={data} failed={data.status === 'error' && isTransient(data.error)} />
      <div className="workspace-bar">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link to="/">Dashboards</Link>
          <span aria-hidden="true">/</span>
        </nav>
        <DashboardTitle />
        <PanelStatus id={dashboard.id} />
        <Toolbar />
      </div>
      <UnsavedChangesGuard />
      <EditorDragProvider>
        <div className="workspace-body">
          <div className="side-panel">
            <LayersPanel />
          </div>
          <div className="workspace-stage">
            <ExampleDataBanner />
            <Canvas />
            <CanvasDock />
          </div>
          <Inspector />
        </div>
      </EditorDragProvider>
    </DashboardEditorProvider>
  );
}

/**
 * In the bar of the editor: this dashboard is on the panel, or one click puts it there. With
 * unsaved changes, the same click saves first ("Save and show"): the panel shows the saved
 * dashboard, so a command without the save would show the old version.
 */
function PanelStatus({ id }: { id: string }) {
  const { state, actions } = useDashboardEditor();
  const dashboards = useResource<DashboardsResponse>('/api/dashboards');
  if (dashboards.status !== 'ok') return null;
  if (dashboards.data.activeDashboardId === id) return <span className="chip">On the panel</span>;
  if (!state.dirty) return <ActivateDashboard id={id} name={state.document.name} />;
  return <ActivateDashboard id={id} name={state.document.name} label="Save and show" before={() => actions.save()} disabled={state.invalidForm || !state.editable} />;
}

/**
 * The name of the dashboard in the bar of the editor. A click (or Enter) on it changes it to a text
 * field: Enter or a click outside keeps the new name (a `rename`, one history entry, saved with
 * the dashboard), Escape keeps the old one.
 */
function DashboardTitle() {
  const { state, actions } = useDashboardEditor();
  const [editing, setEditing] = useState(false);
  const name = state.document.name;
  if (!editing) {
    return (
      <h1>
        <button type="button" className="title-button" onClick={() => setEditing(true)} disabled={!state.editable} title="Rename">
          {name}
        </button>
      </h1>
    );
  }
  const finish = (value: string | null) => {
    setEditing(false);
    if (value !== null) actions.dispatch({ type: 'rename', name: value });
  };
  return (
    <h1>
      <input
        className="title-input"
        aria-label="Dashboard name"
        defaultValue={name}
        maxLength={MAX_NAME_LENGTH}
        autoFocus
        onFocus={(event) => event.currentTarget.select()}
        onBlur={(event) => finish(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          else if (event.key === 'Escape') finish(null);
        }}
      />
    </h1>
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
      <section className="page">
        <h1>Dashboard</h1>
        {dashboard.status === 'ok' ? null : <ResourceStatus state={dashboard} />}
      </section>
    );
  }
  return (
    <section className="workspace">
      <DashboardEditor key={shown.id} dashboard={shown} />
    </section>
  );
}
