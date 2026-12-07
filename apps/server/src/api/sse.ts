import type { DomainEvent } from '@magicdashboard/types';

/** Each `DomainEvent` type, so the SSE stream subscribes to all of them. */
export const SSE_EVENT_TYPES = [
  'snapshot.updated',
  'snapshot.stale',
  'dashboard.changed',
  'dashboard.deleted',
  'dashboard.activated',
  'connection.changed',
  'command.issued',
  'refresh.requested',
  'refresh.scheduled',
  'refresh.completed',
  'refresh.failed',
  'render.finished',
  'present.finished',
  'network.changed',
  'time.synced',
] as const satisfies readonly DomainEvent['type'][];

// A type that is not in the list above fails to compile here.
type Missing = Exclude<DomainEvent['type'], (typeof SSE_EVENT_TYPES)[number]>;
const allTypesListed: [Missing] extends [never] ? true : Missing = true;
void allTypesListed;

/** What the SSE stream sends for one event: the type and ids, never data (architecture §7). */
export type SseMessage = { readonly type: string } & Readonly<Record<string, string | boolean | null>>;

/**
 * The projection of a bus event for the SSE stream: an allowlist for each type, never the event
 * object itself. So a field that a later card adds to an event does not go to the browser until
 * someone adds it here. `command.issued` gives only the command type and the source; the
 * other fields of a command (ids, an SSID) stay on the server.
 */
export const toSseMessage = (event: DomainEvent): SseMessage => {
  switch (event.type) {
    case 'snapshot.updated':
    case 'snapshot.stale':
      return { type: event.type, key: event.key };
    case 'dashboard.changed':
    case 'dashboard.deleted':
    case 'dashboard.activated':
      return { type: event.type, id: event.id };
    case 'connection.changed':
      return { type: event.type, id: event.id, change: event.change };
    case 'command.issued':
      return { type: event.type, command: event.command.type, source: event.source };
    case 'refresh.requested':
      return { type: event.type, force: event.force };
    case 'refresh.scheduled':
      return { type: event.type, at: event.at };
    case 'refresh.completed':
      return { type: event.type, frameHash: event.frameHash };
    case 'refresh.failed':
      return { type: event.type, reason: event.reason };
    case 'render.finished':
    case 'present.finished':
      // Only the result: the durations and the failure kind are in `GET /api/health` (card 2.14).
      return { type: event.type, ok: event.ok };
    case 'network.changed':
      return { type: event.type, online: event.online };
    case 'time.synced':
      return { type: event.type };
  }
};

/** One SSE message: the JSON goes in one `data:` line (JSON has no raw line break). */
export const sseFrame = (message: SseMessage): string => `data: ${JSON.stringify(message)}\n\n`;
