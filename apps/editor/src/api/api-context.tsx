import { createContext, use, useCallback, useEffect, useSyncExternalStore, type ReactNode } from 'react';

import type { ConnectionStatus } from './event-stream';
import type { ResourceState } from './resources';
import type { EditorServices } from './services';

const ApiContext = createContext<EditorServices | null>(null);

/** Gives the services to the routes and keeps the SSE stream open while the editor is open. */
export function ApiProvider({ services, children }: { services: EditorServices; children: ReactNode }) {
  useEffect(() => services.start(), [services]);
  return <ApiContext value={services}>{children}</ApiContext>;
}

function useServices(): EditorServices {
  const services = use(ApiContext);
  if (services === null) throw new Error('ApiProvider is missing');
  return services;
}

/**
 * The response of `GET path`, requested again when the SSE stream says that it changed. The type
 * parameter is the response type of the route: the editor trusts the API of its own server.
 */
export function useResource<T>(path: string): ResourceState<T> {
  const { resources } = useServices();
  // Stable functions: a new `subscribe` at each render would subscribe again at each render.
  const subscribe = useCallback((listener: () => void) => resources.subscribe(path, listener), [resources, path]);
  const getSnapshot = useCallback(() => resources.get(path), [resources, path]);
  return useSyncExternalStore(subscribe, getSnapshot) as ResourceState<T>;
}

/** The HTTP client, for a mutation (a `GET` goes through `useResource`). */
export function useApiClient(): EditorServices['client'] {
  return useServices().client;
}

export function useConnectionStatus(): ConnectionStatus {
  const { connection } = useServices();
  return useSyncExternalStore(connection.subscribe, connection.status);
}
