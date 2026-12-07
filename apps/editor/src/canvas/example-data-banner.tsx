import { exampleDataCount, withRealProviders } from './document';
import { useDashboardEditor } from './editor-context';

/**
 * A warning above the canvas while a widget uses an example provider: the panel then shows fixed
 * example data, not real data. "Use real data" binds each example slot to a real provider of its
 * capability (one change that undo reverts); "Save" sends it to the device.
 */
export function ExampleDataBanner() {
  const { state, actions, meta } = useDashboardEditor();
  const count = exampleDataCount(state.document.widgets);
  if (count === 0) return null;
  const fixable = withRealProviders(state.document, meta.providers) !== state.document;
  const widgets = count === 1 ? '1 widget shows' : `${count} widgets show`;
  return (
    <div className="example-data-banner" role="note" aria-label="Example data">
      <p>
        <strong>{widgets} example data, not real data.</strong> The e-ink panel shows the same example data.
        {fixable ? ' Select “Use real data”, then “Save”.' : meta.providers === null ? null : ' No installed provider gives real data for it.'}
      </p>
      {fixable ? (
        <button type="button" className="primary" onClick={() => actions.dispatch({ type: 'realData', providers: meta.providers })} disabled={!state.editable}>
          Use real data
        </button>
      ) : null}
    </div>
  );
}
