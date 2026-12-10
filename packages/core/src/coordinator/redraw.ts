import type { RedrawRule } from '@magicdashboard/sdk/widget';
import type { SlotState } from '@magicdashboard/types';
import type { ResolvedInstanceSlots } from '../dashboard/resolve.js';

// The redraw rules of ADR-0031 [PROPOSED]: which data a tile draws at a refresh. Pure: the
// executor of the coordinator keeps the data that the panel shows, and gives the monotonic time
// (AGENTS.md rule 13).

/** What one tile shows on the panel now. */
export type ShownTile = {
  /** The instance as it was drawn (type, version, layout, config, bindings): another instance releases the rule. */
  readonly signature: string;
  /** The data that the tile drew. */
  readonly slots: ResolvedInstanceSlots;
  /** The monotonic time of the last refresh that changed the pixels of the tile. */
  readonly changedAtMono: number;
};

export type RedrawDecision =
  /** Keep the pixels that the panel shows: the tile is not drawn again. */
  | { readonly kind: 'hold' }
  /** Draw the tile with these data (each item is the shown one or the new one). */
  | { readonly kind: 'draw'; readonly slots: ResolvedInstanceSlots };

const hasValue = (state: SlotState<unknown>): state is Extract<SlotState<unknown>, { value: unknown }> => state.status === 'ok' || state.status === 'stale';

/** The data of a capability are JSON (validated at the edge), so their JSON text compares them. */
const differ = (_slot: string, shown: unknown, next: unknown): boolean => JSON.stringify(shown) !== JSON.stringify(next);

/** A new state of an item: the status, or the error of an `error` or `stale` item. */
const statusChanged = (shown: SlotState<unknown>, next: SlotState<unknown>): boolean =>
  shown.status !== next.status ||
  (shown.status === 'error' && next.status === 'error' && shown.error.code !== next.error.code) ||
  (shown.status === 'stale' && next.status === 'stale' && shown.lastError?.code !== next.lastError?.code);

const asList = (entry: SlotState<unknown> | SlotState<unknown>[] | undefined): SlotState<unknown>[] | null =>
  entry === undefined ? null : Array.isArray(entry) ? entry : [entry];

/** `true` when a slot has other items or an item has another state: the rule does not hold it. */
const shapeOrStatusChanged = (shown: ResolvedInstanceSlots, next: ResolvedInstanceSlots): boolean => {
  const names = new Set([...Object.keys(shown), ...Object.keys(next)]);
  for (const name of names) {
    const a = asList(shown[name]);
    const b = asList(next[name]);
    if (a === null || b === null || a.length !== b.length || Array.isArray(shown[name]) !== Array.isArray(next[name])) return true;
    if (a.some((item, i) => statusChanged(item, b[i]!))) return true;
  }
  return false;
};

/** One item: the new state, or the shown one when the change is not significant. */
const mergeItem = (name: string, shown: SlotState<unknown>, next: SlotState<unknown>, significant: NonNullable<RedrawRule['significant']>): SlotState<unknown> => {
  if (statusChanged(shown, next) || !hasValue(shown) || !hasValue(next)) return next;
  return significant(name, shown.value, next.value) ? next : shown;
};

/**
 * The data that a tile draws at this refresh (ADR-0031 [PROPOSED]):
 * - `release` (a forced refresh), no shown tile, or another instance: all the new data;
 * - inside `holdMs` after the last change of its pixels, and with no new state of an item: `hold`;
 * - else each item (each row of a `many` slot) takes the new value only when `significant`
 *   says so; a new number of items, or a new state of an item, takes the new data of that item.
 */
export const decideRedraw = (input: {
  readonly rule: RedrawRule | undefined;
  readonly shown: ShownTile | undefined;
  readonly signature: string;
  readonly next: ResolvedInstanceSlots;
  readonly nowMono: number;
  readonly release: boolean;
}): RedrawDecision => {
  const { rule, shown, next } = input;
  if (input.release || shown === undefined || shown.signature !== input.signature) return { kind: 'draw', slots: next };
  const changedShape = shapeOrStatusChanged(shown.slots, next);
  if (changedShape) {
    // A new state is always drawn; with the same number of items, the other items keep their rule.
    if (!Object.keys(next).every((name) => asList(shown.slots[name])?.length === asList(next[name])?.length)) return { kind: 'draw', slots: next };
  } else if (rule?.holdMs !== undefined && input.nowMono - shown.changedAtMono < rule.holdMs) {
    return { kind: 'hold' };
  }
  const significant = rule?.significant ?? differ;
  const slots: Record<string, SlotState<unknown> | SlotState<unknown>[]> = {};
  for (const [name, entry] of Object.entries(next)) {
    const before = shown.slots[name]!;
    slots[name] = Array.isArray(entry)
      ? entry.map((item, i) => mergeItem(name, (before as SlotState<unknown>[])[i]!, item, significant))
      : mergeItem(name, before as SlotState<unknown>, entry, significant);
  }
  return { kind: 'draw', slots };
};
