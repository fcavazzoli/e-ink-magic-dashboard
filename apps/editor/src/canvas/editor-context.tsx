import type { AnyWidget, WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Ctx, Dashboard } from '@magicdashboard/types';
import { createContext, use, useCallback, useMemo, useReducer, useState, type ReactNode } from 'react';

import type { ApiError } from '../api/api-client';
import { useApiClient } from '../api/api-context';
import type { ProviderEntry } from '../providers/provider-options';
import { toWriteBody, type EditorDocument } from './document';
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
  };
  readonly actions: {
    readonly dispatch: (action: EditorAction) => void;
    readonly save: () => Promise<void>;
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
  children,
}: {
  dashboard: Dashboard;
  registry: WidgetRegistry;
  ctx: Ctx;
  providers: readonly ProviderEntry[] | null;
  providersError: boolean;
  children: ReactNode;
}) {
  const client = useApiClient();
  const [state, dispatch] = useReducer(editorReducer, dashboard, initialEditorState);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({ status: 'idle' });
  const [invalidForms, setInvalidForms] = useState<ReadonlySet<string>>(() => new Set());
  const document = state.history.present;

  const save = useCallback(async () => {
    setSaveStatus({ status: 'saving' });
    try {
      const saved = await client.send<Dashboard>('PUT', `/api/dashboards/${encodeURIComponent(dashboard.id)}`, toWriteBody(document));
      dispatch({ type: 'saved', dashboard: saved });
      setSaveStatus({ status: 'idle' });
    } catch (error) {
      setSaveStatus({ status: 'error', error: error as ApiError });
    }
  }, [client, dashboard.id, document]);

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
      },
      // The controls are disabled while the server saves; this also stops a change from a
      // keyboard shortcut in that time.
      actions: { dispatch: editable ? dispatch : selectOnly(dispatch), save, setFormValidity },
      meta: { dashboardId: dashboard.id, registry, ctx, widgetOf: (widgetType) => registry.get(widgetType), providers, providersError },
    };
  }, [document, state, saveStatus, invalidForms, save, setFormValidity, dashboard.id, registry, ctx, providers, providersError]);

  return <DashboardEditorContext value={value}>{children}</DashboardEditorContext>;
}
