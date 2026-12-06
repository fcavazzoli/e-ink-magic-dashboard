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
 * - `mock:<capability>` → `ok` with the `full` example;
 * - `mock:<capability>:minimal` → `ok` with the `minimal` example;
 * - `mock:<capability>:error` → `error` (`upstream`), as the mock of the server (HTTP 503);
 * - `mock:<capability>:slow` and any other provider → `loading`;
 * - no binding (`null` or no entry) → `unbound`.
 */
export type SlotData = Record<string, SlotState<unknown> | SlotState<unknown>[]>;

const MOCK_ERROR: SlotState<never> = { status: 'error', error: { code: 'upstream', message: 'The example provider returns an error.' } };

/** The local state of one binding of `slot`. */
export const localSlotState = (binding: { readonly providerId: string }, slot: AnySlot, ctx: Ctx): SlotState<unknown> => {
  const prefix = `mock:${slot.capability.id}`;
  const observedAt = (ctx.now ?? new Date(0)).toISOString();
  const example = (variant: 'full' | 'minimal'): SlotState<unknown> => {
    const parsed = slot.capability.data.safeParse(slot.capability.examples[variant]);
    return parsed.success ? { status: 'ok', value: parsed.data, observedAt } : { status: 'error', error: { code: 'schema', message: 'The example does not validate.' } };
  };
  switch (binding.providerId) {
    case prefix:
      return example('full');
    case `${prefix}:minimal`:
      return example('minimal');
    case `${prefix}:error`:
      return MOCK_ERROR;
    default:
      return { status: 'loading' };
  }
};
