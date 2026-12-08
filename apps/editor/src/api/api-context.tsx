import { createContext, use, useCallback, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';

import type { ConnectionStatus } from './event-stream';
import { createRecheck, type Recheck } from './recheck';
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

/**
 * Requests `path` again now (a route that knows that its data changed, for example after its own
 * save). The SSE stream also says it, but a stream that connects late (a slow device, a
 * reconnection) can miss the message: the route does not wait for it.
 */
export function useRequestAgain(): (path: string) => void {
  const { resources } = useServices();
  return useCallback((path: string) => resources.invalidate((candidate) => candidate === path), [resources]);
}

/** The HTTP client, for a mutation (a `GET` goes through `useResource`). */
export function useApiClient(): EditorServices['client'] {
  return useServices().client;
}

/** `true` while the editor can send one more device command (card 1.34), and the budget to count one. */
export function useCommandBudget(): { available: boolean; budget: EditorServices['commandBudget'] } {
  const { commandBudget } = useServices();
  return { available: useSyncExternalStore(commandBudget.subscribe, commandBudget.available), budget: commandBudget };
}

export function useConnectionStatus(): ConnectionStatus {
  const { connection } = useServices();
  return useSyncExternalStore(connection.subscribe, connection.status);
}

/**
 * Requests `path` again while `waiting` is true, after a wait that grows (`createRecheck`): for a
 * state that the server does not tell with an event. `answer` is the answer on the screen: each
 * new answer counts as the end of one wait.
 */
export function useRecheck(path: string, waiting: boolean, answer: unknown): void {
  const { resources, timers } = useServices();
  const recheck = useRef<Recheck | null>(null);
  useEffect(() => {
    const current = createRecheck({ timers, request: () => resources.invalidate((candidate) => candidate === path) });
    recheck.current = current;
    return () => {
      current.stop();
      if (recheck.current === current) recheck.current = null;
    };
  }, [resources, timers, path]);
  useEffect(() => {
    recheck.current?.update(waiting);
  }, [waiting, answer]);
}
