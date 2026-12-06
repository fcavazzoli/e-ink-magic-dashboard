import { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';

import { ApiErrorMessage } from '../api/resource-status';
import { useApiClient } from '../api/api-context';
import { toWriteBody } from '../canvas/document';
import { useDashboardEditor } from '../canvas/editor-context';
import { createPreviewController, type PreviewState } from './preview-controller';

const browserUrls = {
  create: (blob: Blob) => URL.createObjectURL(blob),
  revoke: (url: string) => URL.revokeObjectURL(url),
};

/**
 * What the panel shows (no state of its own, so a static render tests it). `current`: the JSON of
 * the write body of the document now. The image is out of date, and an error is not shown, when
 * its body is not `current`. `invalidForm`: a form shows a value that its schema rejects.
 */
export function PreviewView({ state, current, invalidForm, onRequest }: { state: PreviewState; current: string; invalidForm: boolean; onRequest: () => void }) {
  const noteId = useId();
  const loading = state.request.status === 'loading';
  const outdated = state.image !== null && state.image.body !== current;
  // An error of an earlier version of the document can be wrong now: the next request shows it again if it is still true.
  const error = state.request.status === 'error' && state.request.body === current ? state.request.error : null;
  return (
    <section className="preview" aria-label="Server preview">
      <div className="preview-bar">
        <h2>Server preview</h2>
        <button type="button" onClick={onRequest} disabled={loading || invalidForm} aria-describedby={noteId}>
          {loading ? 'Rendering…' : 'Preview on the server'}
        </button>
        <span id={noteId} className="form-blocked" aria-live="polite">
          {invalidForm ? 'Correct the value in the form before you request a preview.' : null}
        </span>
      </div>
      <p className="muted">
        The server draws the dashboard as it is in the editor, with the unsaved changes, and with the data that it has now. Profile: file (RGB). The
        HAT (E) preview with the colors of the panel is not available: the HAT (E) work is deferred.
      </p>
      {error === null ? null : <ApiErrorMessage error={error} />}
      {state.image === null ? (
        <p className="muted" role="status" aria-label="Preview status">
          {loading ? 'The server draws the preview…' : 'No preview yet.'}
        </p>
      ) : (
        <>
          <p className="muted" role="status" aria-label="Preview status">
            {loading
              ? 'The server draws a new preview. The image below is the last preview.'
              : outdated
                ? 'The dashboard changed after this preview. Request a new preview to see the changes.'
                : 'The preview shows the dashboard as it is now.'}
          </p>
          <img className={outdated ? 'preview-image preview-outdated' : 'preview-image'} src={state.image.url} width={800} height={480} alt="Server preview of the dashboard" />
        </>
      )}
    </section>
  );
}

/**
 * The server preview of the dashboard editor (card 1.32) [PROPOSED, ADR-0018, row "Editor server
 * preview"]. The user requests it with a button: one request at a time, never for each edit.
 */
export function PreviewPanel() {
  const client = useApiClient();
  const { state, meta } = useDashboardEditor();
  const [controller] = useState(() => createPreviewController({ client, urls: browserUrls }));
  useEffect(() => controller.attach(), [controller]);
  const preview = useSyncExternalStore(controller.subscribe, controller.state);
  const body = useMemo(() => toWriteBody(state.document), [state.document]);
  const json = useMemo(() => JSON.stringify(body), [body]);
  return (
    <PreviewView
      state={preview}
      current={json}
      // A value that the form rejects is not in the document: a preview would not show what the user sees.
      invalidForm={state.invalidForm}
      onRequest={() => void controller.request(meta.dashboardId, body)}
    />
  );
}
