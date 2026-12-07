import type { ApiError } from './api-client';

/**
 * A cache of the `GET` responses of the API that the open routes show (card 1.28). The SSE
 * stream says what changed (types and ids only); the editor then requests again only those paths
 * (`invalidate`). After a reconnection, the editor cannot know what changed while it was not
 * connected, so it requests again all the paths that it shows.
 */
export type ResourceState<T> =
  | { readonly status: 'loading' }
  /**
   * `stale`: the server said that the data changed, and the new response did not come yet. A
   * list can show the old data; the dashboard editor waits, so that it never starts from an old
   * copy of the document.
   */
  | { readonly status: 'ok'; readonly data: T; readonly stale?: true }
  | { readonly status: 'error'; readonly error: ApiError };

export type ResourceStore = {
  /** The state of `path`. The object is the same until the state changes (`useSyncExternalStore`). */
  get(path: string): ResourceState<unknown>;
  /** The first subscriber of a path requests it. A path whose last request failed is requested again when a route shows it again. */
  subscribe(path: string, listener: () => void): () => void;
  /** Requests again each subscribed path for which `matches` is true. */
  invalidate(matches: (path: string) => boolean): void;
};

type Entry = {
  state: ResourceState<unknown>;
  listeners: Set<() => void>;
  /** The number of the last request: an older response does not replace a newer one. */
  generation: number;
  /** No route showed the path when it changed: the next subscriber requests it again. */
  stale: boolean;
};

const LOADING: ResourceState<never> = { status: 'loading' };

export function createResourceStore(options: { load: (path: string) => Promise<unknown>; toError: (error: unknown) => ApiError }): ResourceStore {
  const entries = new Map<string, Entry>();

  const notify = (entry: Entry) => {
    for (const listener of entry.listeners) listener();
  };

  const load = (path: string, entry: Entry) => {
    entry.generation += 1;
    entry.stale = false;
    const generation = entry.generation;
    options.load(path).then(
      (data) => {
        if (entry.generation !== generation) return;
        entry.state = { status: 'ok', data };
        notify(entry);
      },
      (error: unknown) => {
        if (entry.generation !== generation) return;
        entry.state = { status: 'error', error: options.toError(error) };
        notify(entry);
      },
    );
  };

  return {
    get: (path) => entries.get(path)?.state ?? LOADING,
    subscribe: (path, listener) => {
      let entry = entries.get(path);
      if (entry === undefined) {
        entry = { state: LOADING, listeners: new Set(), generation: 0, stale: false };
        entries.set(path, entry);
        load(path, entry);
      } else if (entry.stale) {
        // The old data (marked as stale) stays on the screen until the new response comes.
        load(path, entry);
      } else if (entry.state.status === 'error' && entry.listeners.size === 0) {
        // A route that shows a failed path again tries again: the cause can be gone (for example,
        // the server was down for a short time). A second subscriber of a shown path does not.
        load(path, entry);
      }
      const current = entry;
      current.listeners.add(listener);
      return () => {
        current.listeners.delete(listener);
      };
    },
    invalidate: (matches) => {
      for (const [path, entry] of entries) {
        if (!matches(path)) continue;
        // The old data stays until the new response comes, marked as stale.
        if (entry.state.status === 'ok' && entry.state.stale !== true) entry.state = { status: 'ok', data: entry.state.data, stale: true };
        // A path that no route shows now is requested when a route shows it again.
        if (entry.listeners.size === 0) entry.stale = true;
        else {
          notify(entry);
          load(path, entry);
        }
      }
    },
  };
}

/** `GET /api/health`: the health per area and the metrics (card 2.14). */
export const HEALTH_PATH = '/api/health';

/** `GET /api/dashboards/:id/data`: the data states of the instances of one dashboard (card 1.33). */
const dashboardDataPath = /^\/api\/dashboards\/[^/]+\/data$/;

/**
 * The paths to request again for one message of the SSE stream [PROPOSED, ADR-0018]. A `state`
 * message comes first on each connection: after a reconnection (a server restart), anything can
 * have changed, so all paths. (The services skip the `state` message of the first connection,
 * except for the failed paths: the routes requested their paths just before.)
 */
export function pathsChangedBy(type: string): (path: string) => boolean {
  switch (type) {
    case 'state':
      return () => true;
    case 'dashboard.changed':
    case 'dashboard.deleted':
    case 'dashboard.activated':
      return (path) => path.startsWith('/api/dashboards') || path.startsWith('/api/display/state') || path.startsWith('/api/data/');
    case 'refresh.requested':
    case 'refresh.scheduled':
      return (path) => path.startsWith('/api/display/state');
    // The end of a refresh changes the display area and the metrics of `/api/health` (card 2.14).
    case 'refresh.completed':
    case 'refresh.failed':
    case 'time.synced':
      return (path) => path.startsWith('/api/display/state') || path === HEALTH_PATH;
    // A render that gives the same frame has no `refresh.*` event: its metric still changes.
    case 'render.finished':
    case 'network.changed':
      return (path) => path === HEALTH_PATH;
    case 'snapshot.updated':
    case 'snapshot.stale':
      return (path) => path.startsWith('/api/data/') || dashboardDataPath.test(path) || path === HEALTH_PATH;
    case 'connection.changed':
      return (path) => path.startsWith('/api/providers');
    default:
      return () => false;
  }
}
