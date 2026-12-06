import type { Binding, Ctx, SlotState, Snapshot } from '@magicdashboard/types';

/**
 * The step `Snapshot` → `SlotState` (ADR-0011, architecture §5). A pure function:
 *
 * - binding `null` → `unbound` (also if a snapshot exists);
 * - no snapshot, or no `value` and no `lastError` → `loading`;
 * - no `value` and a `lastError` → `error`;
 * - a `value` and a `lastError` → `stale` with `lastError`;
 * - a `value` older than `maxAgeMs` (`ctx.now − fetchedAt > maxAgeMs`), or with a `fetchedAt`
 *   that does not parse, → `stale`;
 * - any other `value` → `ok`.
 *
 * With `ctx.now = null` (unsynced clock) the age cannot be measured, so a slot never becomes
 * `stale` because of time. The `value.data` is not validated here. The provider runner
 * validated it against the capability schema before the record; the snapshot store does not
 * validate it again on read from `snapshots.json` [PROPOSED, ADR-0018].
 */
export const toSlotState = <T = unknown>(
  snapshot: Snapshot | undefined,
  binding: Binding | null,
  maxAgeMs: number,
  ctx: Ctx,
): SlotState<T> => {
  if (binding === null) return { status: 'unbound' };
  if (snapshot === undefined) return { status: 'loading' };
  const { value, lastError } = snapshot;
  if (value === null) return lastError === null ? { status: 'loading' } : { status: 'error', error: lastError };
  const data = value.data as T;
  if (lastError !== null) return { status: 'stale', value: data, observedAt: value.observedAt, lastError };
  // A `fetchedAt` that does not parse gives an age of NaN: the value counts as expired.
  const expired = ctx.now !== null && !(ctx.now.getTime() - Date.parse(value.fetchedAt) <= maxAgeMs);
  return expired
    ? { status: 'stale', value: data, observedAt: value.observedAt }
    : { status: 'ok', value: data, observedAt: value.observedAt };
};
