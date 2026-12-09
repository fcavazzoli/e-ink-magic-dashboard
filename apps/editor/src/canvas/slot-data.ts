import { exampleFor } from '@magicdashboard/capabilities';
import type { AnySlot } from '@magicdashboard/sdk/widget';
import type { Ctx, SlotState } from '@magicdashboard/types';

/**
 * The local slot data of the canvas (card 1.29) [PROPOSED, ADR-0018, row "Editor canvas data"]:
 * what the editor draws without the server. It draws each slot that is bound to a mock provider
 * with the examples of its capability, as the mock provider of the server returns them. Thus a
 * new widget shows data at once, also before the save. Since card 1.33 the canvas uses this
 * local state only where the server has no state for the binding (an unsaved binding, or a
 * dashboard that is not active): `data-states.ts` decides [PROPOSED, ADR-0018, row "Editor data
 * states"].
 *
 * - `mock:<capability>` → `ok` with the `full` example for the query (`exampleFor`);
 * - `mock:<capability>:minimal` → `ok` with the `minimal` example for the query;
 * - `mock:<capability>:error` → `error` (`upstream`), as the mock of the server (HTTP 503);
 * - `system` for `time.clock` → `ok` with the time of the editor (`ctx.now`) rounded down to the
 *   step of the query, as the system provider of the server does. The system provider needs no
 *   network, so the canvas shows the clock also before the save and on a dashboard that is not active;
 * - `mock:<capability>:slow` and any other provider → `loading`;
 * - no binding (`null` or no entry) → `unbound`.
 */
export type SlotData = Record<string, SlotState<unknown> | SlotState<unknown>[]>;

const SYSTEM_PROVIDER_ID = 'system';

/** The `time.clock` data of the system provider: the time of the editor rounded down to `stepMinutes` (`roundDownToStep` of the server). */
const systemClock = (query: Readonly<Record<string, unknown>> | undefined, slot: AnySlot, ctx: Ctx): SlotState<unknown> => {
  const parsedQuery = slot.capability.query.safeParse(query ?? {});
  if (!parsedQuery.success || ctx.now === undefined || ctx.now === null) return { status: 'loading' };
  const now = ctx.now;
  const stepMs = (parsedQuery.data as { stepMinutes: number }).stepMinutes * 60_000;
  const value = slot.capability.data.safeParse({ time: new Date(Math.floor(now.getTime() / stepMs) * stepMs).toISOString() });
  return value.success ? { status: 'ok', value: value.data, observedAt: now.toISOString() } : { status: 'loading' };
};

const MOCK_ERROR: SlotState<never> = { status: 'error', error: { code: 'upstream', message: 'The example provider returns an error.' } };

/** The local state of one binding of `slot`. */
export const localSlotState = (binding: { readonly providerId: string; readonly query?: Readonly<Record<string, unknown>> }, slot: AnySlot, ctx: Ctx): SlotState<unknown> => {
  const prefix = `mock:${slot.capability.id}`;
  const observedAt = (ctx.now ?? new Date(0)).toISOString();
  const example = (variant: 'full' | 'minimal'): SlotState<unknown> => {
    const parsed = slot.capability.data.safeParse(exampleFor(slot.capability, variant, binding.query, ctx.now ?? undefined));
    return parsed.success ? { status: 'ok', value: parsed.data, observedAt } : { status: 'error', error: { code: 'schema', message: 'The example does not validate.' } };
  };
  switch (binding.providerId) {
    case prefix:
      return example('full');
    case `${prefix}:minimal`:
      return example('minimal');
    case `${prefix}:error`:
      return MOCK_ERROR;
    case SYSTEM_PROVIDER_ID:
      return slot.capability.id === 'time.clock' ? systemClock(binding.query, slot, ctx) : { status: 'loading' };
    default:
      return { status: 'loading' };
  }
};
