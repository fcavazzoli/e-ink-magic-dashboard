/**
 * The SSE client of the editor for `GET /api/events` (card 1.25). The server sends a `state`
 * message first on each connection, then one message for each bus event (type and ids only).
 *
 * The browser `EventSource` tries again by itself after a network error, but not after a response
 * that is not a 200 event stream (for example a 503 while the server stops, a 429 of the rate
 * limit or a 502 of the Vite proxy): then it is `CLOSED`. This client opens a new `EventSource`
 * after a wait that doubles from 1 s to 30 s [PROPOSED, ADR-0018], so the editor always connects
 * again after a server restart.
 */

/** One message of the stream: the type and ids, never data (architecture §7). */
export type StreamMessage = { readonly type: string } & Readonly<Record<string, unknown>>;

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting';

/** The part of `EventSource` that the client uses. */
export type EventSourceLike = {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  close(): void;
};

/** `setTimeout` and `clearTimeout` of the browser; tests give a fake. */
export type StreamTimers = {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

export type EventStream = {
  status(): ConnectionStatus;
  /** Calls `listener` at each change of `status()`. */
  subscribeStatus(listener: () => void): () => void;
  close(): void;
};

/** `EventSource.CLOSED`. */
const CLOSED = 2;
export const FIRST_RETRY_MS = 1000;
export const MAX_RETRY_MS = 30_000;

export function openEventStream(options: {
  url: string;
  createEventSource: (url: string) => EventSourceLike;
  timers: StreamTimers;
  onMessage: (message: StreamMessage) => void;
}): EventStream {
  let status: ConnectionStatus = 'connecting';
  let source: EventSourceLike | undefined;
  let retry: unknown;
  let waitMs = FIRST_RETRY_MS;
  let closed = false;
  const listeners = new Set<() => void>();

  const setStatus = (next: ConnectionStatus) => {
    if (next === status) return;
    status = next;
    for (const listener of listeners) listener();
  };

  const connect = () => {
    retry = undefined;
    const current = options.createEventSource(options.url);
    source = current;
    current.onopen = () => {
      waitMs = FIRST_RETRY_MS;
      setStatus('open');
    };
    current.onmessage = (event) => {
      let message: unknown;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (typeof message === 'object' && message !== null && typeof (message as { type?: unknown }).type === 'string') {
        options.onMessage(message as StreamMessage);
      }
    };
    current.onerror = () => {
      setStatus('reconnecting');
      // A network error: the browser tries again by itself. A `CLOSED` stream: this client does.
      if (current.readyState !== CLOSED || closed || retry !== undefined) return;
      current.close();
      retry = options.timers.setTimeout(connect, waitMs);
      waitMs = Math.min(waitMs * 2, MAX_RETRY_MS);
    };
  };

  connect();

  return {
    status: () => status,
    subscribeStatus: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => {
      closed = true;
      if (retry !== undefined) options.timers.clearTimeout(retry);
      source?.close();
      listeners.clear();
    },
  };
}
