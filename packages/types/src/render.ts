import { z } from 'zod';
import type { CapabilityId, ProviderId, SnapshotKey } from './ids.js';

// Render context: the only time source of a widget
export type Ctx = {
  now: Date | null; // rounded to the minute; null = unsynced clock (no age calculation)
  locale: string; // BCP 47, for example 'es-AR'
  timeZone: string; // IANA, for example 'America/Argentina/Buenos_Aires'
};

// Images that come in the data of a capability
export const imageRefSchema = z.object({
  // normalize: the stored value is `new URL(url).href`. No userinfo: a credential must not be in a URL (INV-003).
  url: z
    .url({ protocol: /^https$/, normalize: true })
    // After normalize, userinfo is always an '@' between 'https://' and the first '/'.
    .refine((url) => !/^https:\/\/[^/?#]*@/i.test(url), {
      message: 'The URL must not contain a username or a password',
    }),
  w: z.number().int().positive().optional(),
  h: z.number().int().positive().optional(),
});
export type ImageRef = z.infer<typeof imageRefSchema>;

// State of a slot as the widget receives it
export type SlotErrorCode = 'auth' | 'rate_limited' | 'timeout' | 'network' | 'schema' | 'upstream' | 'not_supported' | 'no_recent_data' | 'unknown';
export type SlotError = { code: SlotErrorCode; message: string };
export type SlotState<T> =
  | { status: 'unbound' } // no provider assigned
  | { status: 'loading' } // never fetched
  | { status: 'ok'; value: T; observedAt: string } // ISO, wall-clock time
  | { status: 'stale'; value: T; observedAt: string; lastError?: SlotError } // expired, or the last request failed
  | { status: 'error'; error: SlotError }; // failed and there is no previous value

// Persisted snapshot (one per SnapshotKey, shared between widgets)
export type Snapshot = {
  key: SnapshotKey;
  providerId: ProviderId; // also decides which hosts the image cache can use
  capabilityId: CapabilityId;
  value: {
    data: unknown; // validated against the capability schema on read
    dataHash: string;
    observedAt: string; // ISO: the time of the data, as the provider tells it
    fetchedAt: string; // ISO: last successful request, also if the data did not change
  } | null; // null = there was never a successful request
  lastAttemptAt: string | null; // ISO of the last request, successful or not
  lastError: SlotError | null; // error of the last request; null if it was successful
  seq: number; // a late response never overwrites a newer one
};
// value null + lastError null → loading; value null + lastError → error; value + lastError → stale
