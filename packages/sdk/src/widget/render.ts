import type { z } from 'zod';
import type { Ctx, SlotError, SlotState, Theme } from '@magicdashboard/types';
import type { AnySlot, RenderProps, Size, WidgetDefinition, WidgetInput } from './define.js';
import type { JsxElement } from './element.js';
import { ErrorTile, LoadingTile, UnboundTile, UnsyncedIndicator } from './tiles.js';

type Blocking = { status: 'unbound' } | { status: 'loading' } | { status: 'error'; error: SlotError };

const isReady = (state: SlotState<unknown>): boolean => state.status === 'ok' || state.status === 'stale';

// When more than one required slot blocks the render, the tile shows the first one in this
// order: error, then unbound, then loading; between slots with the same status, the first
// slot in the order of `data` [PROPOSED, ADR-0018]. An error needs attention, a missing
// binding needs the user, and loading ends without action.
const rank = { error: 0, unbound: 1, loading: 2 } as const;

const worst = (states: readonly Blocking[]): Blocking | undefined =>
  states.reduce<Blocking | undefined>((found, state) => (found === undefined || rank[state.status] < rank[found.status] ? state : found), undefined);

type Input = SlotState<unknown> | SlotState<unknown>[] | undefined;

/**
 * The value of a slot as `render` receives it. A slot without an entry has no binding: an
 * `unbound` state, or an empty list for a many slot. A many slot keeps at most `max` items,
 * the first ones in the list [PROPOSED, ADR-0018]. A many slot that does not get a list, or
 * a single slot that gets a list, is a `TypeError`.
 */
const normalize = (name: string, slot: AnySlot, input: Input): SlotState<unknown> | SlotState<unknown>[] => {
  if (slot.many) {
    if (input === undefined) return [];
    if (!Array.isArray(input)) throw new TypeError(`renderWidget: the many slot "${name}" did not receive a list`);
    return slot.max === undefined ? input : input.slice(0, slot.max);
  }
  if (input === undefined) return { status: 'unbound' };
  if (Array.isArray(input)) throw new TypeError(`renderWidget: the slot "${name}" is not many and received a list`);
  return input;
};

/** The blocking state of a required slot, or `undefined` if `render` can receive it. */
const blockingOf = (value: SlotState<unknown> | SlotState<unknown>[]): Blocking | undefined => {
  if (Array.isArray(value)) {
    // A required many slot blocks only if the list is empty or no item is ok or stale.
    if (value.length === 0) return { status: 'unbound' };
    if (value.some(isReady)) return undefined;
    return worst(value as Blocking[]);
  }
  return isReady(value) ? undefined : (value as Blocking);
};

/**
 * Adds the fixed "time not synced" indicator in the bottom-right corner of a tile when
 * `ctx.now = null`; with a synced clock it returns `content` with no change. `renderWidget`
 * uses it, and the renderer uses it for the tiles that it draws itself (error and "not
 * available") [PROPOSED, ADR-0018].
 */
export const withUnsyncedIndicator = (content: JsxElement, { size, theme, ctx }: { size: Size; theme: Theme; ctx: Ctx }): JsxElement => {
  if (ctx.now !== null) return content;
  // The content comes first, so the indicator is drawn on top of it.
  return {
    type: 'div',
    props: {
      style: { display: 'flex', position: 'relative', width: size.w, height: size.h },
      children: [content, UnsyncedIndicator({ theme, ctx })],
    },
    key: null,
  };
};

/**
 * Draws a widget. If a required slot is `unbound`, `loading` or `error`, it draws the standard
 * tile of that state and does not call `def.render`. An optional slot reaches `render` in any
 * state (`unbound` when `data` has no entry for it); a many slot reaches it as a list of at
 * most `max` items (empty when `data` has no entry for it). With `ctx.now = null`, it adds the fixed
 * "time not synced" indicator in the bottom-right corner of the tile [PROPOSED, ADR-0018].
 */
export const renderWidget = <S extends Record<string, AnySlot>, Cfg extends z.ZodObject>(
  def: WidgetDefinition<S, Cfg>,
  props: WidgetInput<S, Cfg>,
): JsxElement => {
  const input = props.data as Record<string, Input>;
  const data = Object.fromEntries(Object.entries(def.data).map(([name, slot]) => [name, normalize(name, slot, input[name])]));
  const blocking = worst(
    Object.entries(def.data).flatMap(([name, slot]) => {
      if (slot.optional) return [];
      const state = blockingOf(data[name] as SlotState<unknown> | SlotState<unknown>[]);
      return state === undefined ? [] : [state];
    }),
  );

  const { size, theme, ctx } = props;
  let content: JsxElement;
  if (blocking === undefined) content = def.render({ ...props, data } as unknown as RenderProps<S, Cfg>);
  else if (blocking.status === 'error') content = ErrorTile({ size, theme, ctx, error: blocking.error });
  else if (blocking.status === 'loading') content = LoadingTile({ size, theme, ctx });
  else content = UnboundTile({ size, theme, ctx });

  return withUnsyncedIndicator(content, { size, theme, ctx });
};
