import { ApiError, createApiClient, type ApiClient } from './api-client';
import { openEventStream, type ConnectionStatus, type EventSourceLike, type EventStream, type StreamMessage, type StreamTimers } from './event-stream';
import { createResourceStore, pathsChangedBy, type ResourceStore } from './resources';

/** The connection status of the SSE stream, for `useSyncExternalStore`. */
export type Connection = {
  status(): ConnectionStatus;
  subscribe(listener: () => void): () => void;
};

/** What the routes of the editor use to talk to the server. The composition root makes it one time. */
export type EditorServices = {
  readonly client: ApiClient;
  readonly resources: ResourceStore;
  readonly connection: Connection;
  /** Opens the SSE stream; the result closes it. */
  start(): () => void;
};

const toApiError = (error: unknown): ApiError =>
  error instanceof ApiError ? error : new ApiError(0, 'unknown', 'The editor could not read the answer of the server.');

export function createEditorServices(deps: {
  fetch: typeof fetch;
  createEventSource: (url: string) => EventSourceLike;
  timers: StreamTimers;
}): EditorServices {
  const client = createApiClient({ fetch: deps.fetch });
  const resources = createResourceStore({ load: (path) => client.get(path), toError: toApiError });
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  let stream: EventStream | undefined;
  // The first `state` message of the editor comes just after the routes made their first
  // requests: their responses are new, so it requests again only the failed paths. Each later
  // `state` message is a reconnection, after which anything can have changed: all paths.
  let firstState = true;
  const onMessage = (message: StreamMessage) => {
    if (message.type === 'state' && firstState) {
      firstState = false;
      resources.invalidate((path) => resources.get(path).status === 'error');
      return;
    }
    resources.invalidate(pathsChangedBy(message.type));
  };

  return {
    client,
    resources,
    connection: {
      status: () => stream?.status() ?? 'connecting',
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    start: () => {
      const current = openEventStream({
        url: '/api/events',
        createEventSource: deps.createEventSource,
        timers: deps.timers,
        // The SSE stream says what changed; the editor requests those paths again.
        onMessage,
      });
      stream = current;
      const unsubscribe = current.subscribeStatus(notify);
      notify();
      return () => {
        unsubscribe();
        current.close();
        if (stream === current) stream = undefined;
        notify();
      };
    },
  };
}
