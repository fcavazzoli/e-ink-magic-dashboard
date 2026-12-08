import { isOnPanel } from '@magicdashboard/types';

import { GRID_CELL } from './document';
import { useDashboardEditor } from './editor-context';

/**
 * The widgets of the dashboard as a list, in the order of the canvas (top left first), as the
 * layers panel of a design tool. A click selects the widget, as a click on the canvas does. Each
 * item says the name and the size in px, and "Off panel" for a widget beside the frame (ADR-0026).
 */
export function LayersPanel() {
  const { state, actions, meta } = useDashboardEditor();
  const widgets = [...state.document.widgets].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
  return (
    <aside className="layers" aria-label="Layers">
      <h2>Layers</h2>
      {widgets.length === 0 ? (
        <p className="muted layers-empty">No widgets yet. Drag one from Widgets onto the canvas.</p>
      ) : (
        <ul>
          {widgets.map((instance) => {
            const { layout } = instance;
            const selected = state.selected === instance.key;
            const summary = state.dataViews.get(instance.key)?.summary ?? null;
            return (
              <li key={instance.key}>
                <button
                  type="button"
                  className={selected ? 'layer layer-selected' : 'layer'}
                  aria-pressed={selected}
                  onClick={() => actions.dispatch({ type: 'select', key: instance.key })}
                >
                  <span className={`layer-dot layer-dot-${summary?.status ?? 'ok'}`} aria-hidden="true" />
                  <span className="layer-name">{meta.widgetOf(instance.widgetType)?.name.en ?? instance.widgetType}</span>
                  {isOnPanel(layout) ? null : <span className="layer-off">Off panel</span>}
                  <span className="layer-size">
                    {layout.w}×{layout.h}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="layers-foot muted">
        Panel 800 × 480 px · {GRID_CELL} px grid
      </p>
    </aside>
  );
}
