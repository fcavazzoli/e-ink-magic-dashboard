import { GRID_CELL } from './document';
import { useDashboardEditor } from './editor-context';

/**
 * The widgets of the dashboard as a list, in the order of the canvas (top left first), as the
 * layers panel of a design tool. A click selects the widget, as a click on the canvas does. Each
 * item says the name, the place and the size in cells, so the list is also a text view of the
 * layout.
 */
export function LayersPanel() {
  const { state, actions, meta } = useDashboardEditor();
  const widgets = [...state.document.widgets].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
  return (
    <aside className="layers" aria-label="Layers">
      <h2>Layers</h2>
      {widgets.length === 0 ? (
        <p className="muted layers-empty">No widgets yet. Add one with “Add widget” in the bar above.</p>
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
                  <span className="layer-size">
                    {layout.w / GRID_CELL}×{layout.h / GRID_CELL}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="layers-foot muted">
        800 × 480 px · {GRID_CELL} px cells
      </p>
    </aside>
  );
}
