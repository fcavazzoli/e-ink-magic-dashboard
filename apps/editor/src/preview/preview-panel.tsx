import { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';

import { ApiErrorMessage } from '../api/resource-status';
import { useApiClient } from '../api/api-context';
import { toWriteBody } from '../canvas/document';
import { useDashboardEditor } from '../canvas/editor-context';
import { createPreviewController, PREVIEW_PROFILES, type PreviewProfile, type PreviewState } from './preview-controller';

const browserUrls = {
  create: (blob: Blob) => URL.createObjectURL(blob),
  revoke: (url: string) => URL.revokeObjectURL(url),
};

const profileLabels: Record<PreviewProfile, string> = {
  file: 'File (RGB)',
  'hat-e': 'HAT (E): the 6 colors of the panel',
};

/**
 * What the panel shows (no state of its own, so a static render tests it). `current`: the JSON of
 * the write body of the document now; `profile`: the profile that the user selected. The image is
 * out of date, and an error is not shown, when its body is not `current` or its profile is not
 * `profile`. `invalidForm`: a form shows a value that its schema rejects.
 */
export function PreviewView({
  state,
  current,
  profile,
  invalidForm,
  onRequest,
  onProfileChange,
}: {
  state: PreviewState;
  current: string;
  profile: PreviewProfile;
  invalidForm: boolean;
  onRequest: () => void;
  onProfileChange: (profile: PreviewProfile) => void;
}) {
  const noteId = useId();
  const profileId = useId();
  const loading = state.request.status === 'loading';
  const outdated = state.image !== null && (state.image.body !== current || state.image.profile !== profile);
  // An error of an earlier version of the document can be wrong now: the next request shows it again if it is still true.
  const error = state.request.status === 'error' && state.request.body === current && state.request.profile === profile ? state.request.error : null;
  return (
    <section className="preview" aria-label="Server preview">
      <div className="preview-bar">
        <h2>Server preview</h2>
        <label htmlFor={profileId}>Profile</label>
        <select id={profileId} value={profile} onChange={(event) => onProfileChange(event.target.value as PreviewProfile)}>
          {PREVIEW_PROFILES.map((id) => (
            <option key={id} value={id}>
              {profileLabels[id]}
            </option>
          ))}
        </select>
        <button type="button" onClick={onRequest} disabled={loading || invalidForm} aria-describedby={noteId}>
          {loading ? 'Rendering…' : 'Preview on the server'}
        </button>
        <span id={noteId} className="form-blocked" aria-live="polite">
          {invalidForm ? 'Correct the value in the form before you request a preview.' : null}
        </span>
      </div>
      <p className="muted">
        The server draws the dashboard as it is in the editor, with the unsaved changes, and with the data that it has now. The HAT (E) profile
        draws with the theme of the panel and shows each pixel in one of its 6 colors, with dithering for images and gradients.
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
                ? 'The dashboard or the profile changed after this preview. Request a new preview to see the changes.'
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
  const [profile, setProfile] = useState<PreviewProfile>('file');
  return (
    <PreviewView
      state={preview}
      current={json}
      profile={profile}
      onProfileChange={setProfile}
      // A value that the form rejects is not in the document: a preview would not show what the user sees.
      invalidForm={state.invalidForm}
      onRequest={() => void controller.request(meta.dashboardId, body, profile)}
    />
  );
}
