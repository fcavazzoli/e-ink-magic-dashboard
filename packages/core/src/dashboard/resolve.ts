import { toSlotState, type WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Ctx, Dashboard, SlotState, Snapshot, SnapshotKey, WidgetInstanceId } from '@magicdashboard/types';
import { readInstance, type ProviderCatalog, type UsableBinding } from './read.js';

/** The data of one instance: one `SlotState` for each slot, a list for a `many` slot. */
export type ResolvedInstanceSlots = Readonly<Record<string, SlotState<unknown> | SlotState<unknown>[]>>;

/** The `slots` map that `renderDashboard` receives (card 1.10), by instance. */
export type ResolvedSlots = ReadonlyMap<WidgetInstanceId, ResolvedInstanceSlots>;

export type ResolveOptions = {
  readonly registry: WidgetRegistry;
  readonly providers: ProviderCatalog;
  readonly ctx: Ctx;
};

/**
 * The `SlotState` of each slot of each instance (architecture §4): the key of each binding
 * comes from `snapshotKey`, the state from `toSlotState` with the `maxAgeMs` of the widget.
 * So two widgets that share a key and have a different `maxAgeMs` can get one `ok` and one
 * `stale` from the same snapshot. A binding that the code cannot use now is `unbound`
 * (`readInstance`). A "not available" instance has no entry: the renderer draws its tile.
 */
export const resolveSlots = (
  dashboard: Dashboard,
  snapshots: ReadonlyMap<SnapshotKey, Snapshot>,
  options: ResolveOptions,
): ResolvedSlots => {
  const result = new Map<WidgetInstanceId, ResolvedInstanceSlots>();
  for (const instance of dashboard.widgets) {
    const view = readInstance(instance, options);
    if (view.status === 'not-available') continue;
    const { maxAgeMs } = view.widget.freshness;
    const stateOf = (usable: UsableBinding): SlotState<unknown> =>
      usable === null
        ? toSlotState(undefined, null, maxAgeMs, options.ctx)
        : toSlotState(snapshots.get(usable.key), usable.binding, maxAgeMs, options.ctx);
    const slots: Record<string, SlotState<unknown> | SlotState<unknown>[]> = {};
    for (const [name, usable] of Object.entries(view.slots)) {
      slots[name] = Array.isArray(usable) ? usable.map(stateOf) : stateOf(usable as UsableBinding);
    }
    result.set(instance.instanceId, slots);
  }
  return result;
};
