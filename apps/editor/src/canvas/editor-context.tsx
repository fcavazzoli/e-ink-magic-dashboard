import type { AnyWidget, WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Ctx, Dashboard } from '@magicdashboard/types';
import { createContext, use, useCallback, useMemo, useReducer, useState, type ReactNode } from 'react';

import type { ApiError } from '../api/api-client';
import { useApiClient } from '../api/api-context';
import type { ProviderEntry } from '../providers/provider-options';
import { instanceDataView, serverDataFor, type InstanceDataView, type ServerData } from './data-states';
import { toWriteBody, type DraftInstance, type EditorDocument } from './document';
import { editorReducer, initialEditorState, isDirty, type EditorAction } from './editor-state';
import { canRedo, canUndo } from './history';

export type SaveStatus = { readonly status: 'idle' } | { readonly status: 'saving' } | { readonly status: 'error'; readonly error: ApiError };

/**
 * What the parts of the dashboard editor (canvas, toolbar, inspector) share: the state, the
 * actions and the fixed inputs of the render. Only `DashboardEditorProvider` knows that the state
 * is a reducer with an undo history.
 */
export type DashboardEditorContextValue = {
  readonly state: {
    readonly document: EditorDocument;
    readonly selected: string | null;
    readonly canUndo: boolean;
    readonly canRedo: boolean;
    readonly dirty: boolean;
    readonly save: SaveStatus;
    /**
     * `false` while the server saves: the save response replaces the history, so a change made
     * in that time would be lost. The canvas, the inspector and the toolbar disable their
     * controls, so the user sees that the document cannot change now. Selection still works.
     */
    readonly editable: boolean;
    /**
     * `true` while a form of the inspector shows a value that its Zod schema rejects (card 1.30).
     * That value is not in the document; Save is disabled, so the user does not save the document
     * and think that the typed value is saved.
     */
    readonly invalidForm: boolean;
    /**
     * The data of each instance (by `key`) and the state of each of its bindings (card 1.33): from
     * the server for a saved binding, else local (`data-states.ts`).
     */
    readonly dataViews: ReadonlyMap<string, InstanceDataView>;
  };
  readonly actions: {
    readonly dispatch: (action: EditorAction) => void;
    /**
     * Saves the present document, or `document` when given (an action and its save in one click:
     * the reducer has the same change, but the closure of this render does not have it yet).
     * `true` after a save, `false` after an error (the toolbar shows the error).
     */
    readonly save: (document?: EditorDocument) => Promise<boolean>;
    /** A form tells whether its value is valid now; `formId` identifies the form. */
    readonly setFormValidity: (formId: string, valid: boolean) => void;
  };
  readonly meta: {
    readonly dashboardId: string;
    readonly registry: WidgetRegistry;
    readonly ctx: Ctx;
    /** The widget of an instance, or `undefined` for a widget that this editor does not have. */
    readonly widgetOf: (widgetType: string) => AnyWidget | undefined;
    /**
     * The providers that the server has installed (`GET /api/providers`, card 1.31); `null` while
     * the list loads or when it could not load (`providersError`).
     */
    readonly providers: readonly ProviderEntry[] | null;
    readonly providersError: boolean;
  };
};

const selectOnly =
  (dispatch: (action: EditorAction) => void) =>
  (action: EditorAction): void => {
    if (action.type === 'select') dispatch(action);
  };

type CachedView = {
  readonly saved: DraftInstance | undefined;
  readonly server: ServerData;
  readonly view: InstanceDataView;
};

/**
 * The data views of the document. A view is made again only when its instance, its saved
 * instance or the server data changes, so the memoized tile of an instance that did not change
 * does not draw again (for example during a drag of a different widget).
 *
 * The cache is a `WeakMap` by instance object, made one time. A write to it during the render
 * is a pure memoization: the same inputs always give the same view, so a render that React
 * repeats or discards gives the same result, and an old instance object goes with the garbage.
 */
function useDataViews(document: EditorDocument, saved: EditorDocument, server: ServerData, registry: WidgetRegistry, ctx: Ctx): ReadonlyMap<string, InstanceDataView> {
  const [cache] = useState(() => new WeakMap<DraftInstance, CachedView>());
  return useMemo(() => {
    const savedByKey = new Map(saved.widgets.map((instance) => [instance.key, instance]));
    const views = new Map<string, InstanceDataView>();
    for (const instance of document.widgets) {
      const widget = registry.get(instance.widgetType);
      if (widget === undefined) continue;
      const savedInstance = savedByKey.get(instance.key);
      let entry = cache.get(instance);
      if (entry === undefined || entry.saved !== savedInstance || entry.server !== server) {
        entry = { saved: savedInstance, server, view: instanceDataView(instance, savedInstance, widget, server, ctx) };
        cache.set(instance, entry);
      }
      views.set(instance.key, entry.view);
    }
    return views;
  }, [cache, document, saved, server, registry, ctx]);
}

const DashboardEditorContext = createContext<DashboardEditorContextValue | null>(null);

export function useDashboardEditor(): DashboardEditorContextValue {
  const value = use(DashboardEditorContext);
  if (value === null) throw new Error('DashboardEditorProvider is missing');
  return value;
}

export function DashboardEditorProvider({
  dashboard,
  registry,
  ctx,
  providers,
  providersError,
  server,
  onSaved,
  children,
}: {
  dashboard: Dashboard;
  registry: WidgetRegistry;
  ctx: Ctx;
  providers: readonly ProviderEntry[] | null;
  providersError: boolean;
  /** The data of the server for this dashboard (`GET /api/dashboards/:id/data`, card 1.33). */
  server: ServerData;
  /** Called after each save: the data of the saved bindings is now a different answer of the server. */
  onSaved?: () => void;
  children: ReactNode;
}) {
  const client = useApiClient();
  const [state, dispatch] = useReducer(editorReducer, dashboard, initialEditorState);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({ status: 'idle' });
  const [invalidForms, setInvalidForms] = useState<ReadonlySet<string>>(() => new Set());
  const document = state.history.present;
  // The answer of the server counts only for the version of the last save or load.
  const current = serverDataFor(server, state.savedUpdatedAt);
  const dataViews = useDataViews(document, state.saved, current, registry, ctx);

  const save = useCallback(
    async (next: EditorDocument = document) => {
      setSaveStatus({ status: 'saving' });
      try {
        const saved = await client.send<Dashboard>('PUT', `/api/dashboards/${encodeURIComponent(dashboard.id)}`, toWriteBody(next));
        dispatch({ type: 'saved', dashboard: saved });
        setSaveStatus({ status: 'idle' });
        onSaved?.();
        return true;
      } catch (error) {
        setSaveStatus({ status: 'error', error: error as ApiError });
        return false;
      }
    },
    [client, dashboard.id, document, onSaved],
  );

  const setFormValidity = useCallback((formId: string, valid: boolean) => {
    setInvalidForms((current) => {
      if (current.has(formId) === !valid) return current;
      const next = new Set(current);
      if (valid) next.delete(formId);
      else next.add(formId);
      return next;
    });
  }, []);

  const value = useMemo<DashboardEditorContextValue>(() => {
    const editable = saveStatus.status !== 'saving';
    return {
      state: {
        document,
        selected: state.selected,
        canUndo: editable && canUndo(state.history),
        canRedo: editable && canRedo(state.history),
        dirty: isDirty(state),
        save: saveStatus,
        editable,
        invalidForm: invalidForms.size > 0,
        dataViews,
      },
      // The controls are disabled while the server saves; this also stops a change from a
      // keyboard shortcut in that time.
      actions: { dispatch: editable ? dispatch : selectOnly(dispatch), save, setFormValidity },
      meta: { dashboardId: dashboard.id, registry, ctx, widgetOf: (widgetType) => registry.get(widgetType), providers, providersError },
    };
  }, [document, state, saveStatus, invalidForms, dataViews, save, setFormValidity, dashboard.id, registry, ctx, providers, providersError]);

  return <DashboardEditorContext value={value}>{children}</DashboardEditorContext>;
}
