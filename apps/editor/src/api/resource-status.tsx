import type { ApiError } from './api-client';
import type { ResourceState } from './resources';

/** An API error as the user sees it: what happened, the message of the server and its code. */
export function ApiErrorMessage({ error }: { error: ApiError }) {
  // Status 0: no answer of the server. `network`: the request did not reach it; any other code: the
  // editor failed on its side (for example, it could not read the answer), so the title does not blame the server.
  const title = error.code === 'network' ? 'Cannot reach the server' : error.status === 0 ? 'The editor could not complete the request' : `The server returned an error (${error.status})`;
  return (
    <div role="alert" className="api-error">
      <strong>{title}</strong>
      <p>{error.message}</p>
      <code>{error.code}</code>
    </div>
  );
}

/** The loading or error state of a resource that is not `ok`. */
export function ResourceStatus({ state }: { state: Exclude<ResourceState<unknown>, { status: 'ok' }> }) {
  return state.status === 'loading' ? <p className="muted">Loading…</p> : <ApiErrorMessage error={state.error} />;
}
