import type { AnySlot, AnyWidget } from '@magicdashboard/sdk/widget';
import type { Dashboard } from '@magicdashboard/types';

import type { ProviderEntry } from '../providers/provider-options';
import { addBindingItem, addInstance, duplicateInstance, fromDashboard, moveInstance, removeBindingItem, removeInstance, renameDocument, resizeInstance, resizeInstanceFrom, setConfig, setLayer, setProvider, setQuery, withRealProviders, type EditorDocument, type Layout, type ResizeEdge } from './document';
import { canRedo, canUndo, commit, redo, startHistory, undo, type History } from './history';

/**
 * The state of the dashboard editor as a pure reducer (card 1.29): the undo history of the
 * document, the document of the last save, the selected instance and the counter of the
 * temporary keys of new instances.
 */
export type EditorState = {
  readonly history: History<EditorDocument>;
  /** The document that the server has: the editor compares it with the present one. */
  readonly saved: EditorDocument;
  /** The `updatedAt` of the dashboard of the last save or load: the data of the server is for this version (card 1.33). */
  readonly savedUpdatedAt: string;
  readonly selected: string | null;
  readonly nextKey: number;
};

export type EditorAction =
  /** `providers`: the list of `GET /api/providers` (or `null`), for the default binding of each slot. */
  /** `at`: the place of a drop on the pasteboard (`dropPlaceFor`); without it, the first free place (`placeFor`). */
  | { readonly type: 'add'; readonly widget: AnyWidget; readonly providers?: readonly ProviderEntry[] | null; readonly at?: Layout | null }
  | { readonly type: 'move'; readonly key: string; readonly x: number; readonly y: number }
  | { readonly type: 'resize'; readonly key: string; readonly widget: Pick<AnyWidget, 'size'>; readonly w: number; readonly h: number }
  /** A drag of an edge or a corner of a box (`resizedFrom`). */
  | { readonly type: 'resizeFrom'; readonly key: string; readonly widget: Pick<AnyWidget, 'size'>; readonly edge: ResizeEdge; readonly dx: number; readonly dy: number }
  | { readonly type: 'layer'; readonly key: string; readonly zIndex: number }
  | { readonly type: 'remove'; readonly key: string }
  /** A copy of the instance beside it, selected (ADR-0029). */
  | { readonly type: 'duplicate'; readonly key: string }
  /** A valid value of the configuration form (card 1.30). */
  | { readonly type: 'config'; readonly key: string; readonly config: Record<string, unknown> }
  /** A valid value of the query form of a slot; `index` is the item of a `many` slot, else `null` (card 1.30). */
  | { readonly type: 'query'; readonly key: string; readonly slot: string; readonly index: number | null; readonly query: Record<string, unknown> }
  /** A different provider for the binding of a slot; `index` as for `query` (card 1.31). */
  | { readonly type: 'provider'; readonly key: string; readonly slot: string; readonly index: number | null; readonly providerId: string }
  /** One more binding at the end of a `many` slot; `providers` as for `add` (ADR-0025). */
  | { readonly type: 'addItem'; readonly key: string; readonly slot: string; readonly widgetSlot: AnySlot; readonly providers?: readonly ProviderEntry[] | null }
  /** Removes the item `index` of a `many` slot (ADR-0025). */
  | { readonly type: 'removeItem'; readonly key: string; readonly slot: string; readonly index: number }
  /** Each binding to an example provider goes to a real provider of its capability, when the server has one. */
  | { readonly type: 'realData'; readonly providers: readonly ProviderEntry[] | null }
  /** A new name for the dashboard (`renameDocument`). */
  | { readonly type: 'rename'; readonly name: string }
  | { readonly type: 'select'; readonly key: string | null }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  /** The server saved the dashboard: its response (with the `instanceId` of each new instance) is the new start of the history. */
  | { readonly type: 'saved'; readonly dashboard: Dashboard };

export const initialEditorState = (dashboard: Dashboard): EditorState => {
  const document = fromDashboard(dashboard);
  return { history: startHistory(document), saved: document, savedUpdatedAt: dashboard.updatedAt, selected: null, nextKey: 1 };
};

const keyExists = (document: EditorDocument, key: string | null): boolean => key !== null && document.widgets.some((instance) => instance.key === key);

/** After undo or redo, the selection stays only if the instance is still in the document. */
const keepSelection = (state: EditorState, history: History<EditorDocument>): EditorState => ({
  ...state,
  history,
  selected: keyExists(history.present, state.selected) ? state.selected : null,
});

const change = (state: EditorState, next: EditorDocument): EditorState => {
  const history = commit(state.history, next);
  return history === state.history ? state : { ...state, history };
};

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const document = state.history.present;
  switch (action.type) {
    case 'add':
    case 'duplicate': {
      // The server accepts any `instanceId`, so a saved instance can have a key such as `new-1`.
      // Each key in the history is a temporary key or a key of the saved document: a key that is
      // in neither is unique.
      let next = state.nextKey;
      while (keyExists(document, `new-${next}`) || keyExists(state.saved, `new-${next}`)) next += 1;
      const key = `new-${next}`;
      const added =
        action.type === 'add' ? addInstance(document, action.widget, key, action.providers ?? null, action.at ?? null) : duplicateInstance(document, action.key, key);
      // A drop on a taken place adds nothing.
      if (added === document) return state;
      return { ...change(state, added), selected: key, nextKey: next + 1 };
    }
    case 'move':
      return change(state, moveInstance(document, action.key, action));
    case 'resize':
      return change(state, resizeInstance(document, action.key, action.widget, action));
    case 'resizeFrom':
      return change(state, resizeInstanceFrom(document, action.key, action.widget, action.edge, action));
    case 'layer':
      return change(state, setLayer(document, action.key, action.zIndex));
    case 'config':
      return change(state, setConfig(document, action.key, action.config));
    case 'query':
      return change(state, setQuery(document, action.key, action.slot, action.index, action.query));
    case 'provider':
      return change(state, setProvider(document, action.key, action.slot, action.index, action.providerId));
    case 'addItem':
      return change(state, addBindingItem(document, action.key, action.slot, action.widgetSlot, action.providers ?? null));
    case 'removeItem':
      return change(state, removeBindingItem(document, action.key, action.slot, action.index));
    case 'realData':
      return change(state, withRealProviders(document, action.providers));
    case 'rename':
      return change(state, renameDocument(document, action.name));
    case 'remove': {
      const next = change(state, removeInstance(document, action.key));
      return next.selected === action.key ? { ...next, selected: null } : next;
    }
    case 'select':
      return { ...state, selected: keyExists(document, action.key) ? action.key : null };
    case 'undo':
      return canUndo(state.history) ? keepSelection(state, undo(state.history)) : state;
    case 'redo':
      return canRedo(state.history) ? keepSelection(state, redo(state.history)) : state;
    case 'saved': {
      // The saved instances have the same order as the body: a new instance gets the key of
      // its `instanceId`, so the selection follows it.
      const saved = fromDashboard(action.dashboard);
      const index = document.widgets.findIndex((instance) => instance.key === state.selected);
      const selected = index === -1 ? null : (saved.widgets[index]?.key ?? null);
      return { history: startHistory(saved), saved, savedUpdatedAt: action.dashboard.updatedAt, selected, nextKey: state.nextKey };
    }
  }
}

/** `true` when the present document is not the saved one. */
export const isDirty = (state: EditorState): boolean => state.history.present !== state.saved;
