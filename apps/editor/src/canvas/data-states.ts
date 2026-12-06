import { canonicalJson } from '@magicdashboard/capabilities';
import type { AnySlot, AnyWidget } from '@magicdashboard/sdk/widget';
import type { Ctx, SlotState } from '@magicdashboard/types';

import type { DraftInstance } from './document';
import { localSlotState, type SlotData } from './slot-data';

/**
 * The data states of the canvas (card 1.33) [PROPOSED, ADR-0018, row "Editor data states"].
 *
 * The server gives the `SlotState` of each slot of each saved instance of a dashboard in one
 * request (`GET /api/dashboards/:id/data`). For each binding, the canvas shows:
 *
 * - the state of the server (`server`), when the binding is saved and did not change since the
 *   save. The server knows only the saved bindings;
 * - the local state of `slot-data.ts` (the example of a mock, or `loading`) when the binding is
 *   not saved or changed since the save (`unsaved`), when the server has no state for it yet
 *   (`no-server-state`), or when the server never requested it because the dashboard is not
 *   active (`inactive`: the scheduler requests only the keys of the active dashboard).
 *
 * A change of the configuration or of the layout does not change the data: only the bindings
 * count.
 */

/** The data of one instance in the answer of `GET /api/dashboards/:id/data`. */
export type ServerInstanceData =
  | { readonly instanceId: string; readonly status: 'available'; readonly slots: Readonly<Record<string, SlotState<unknown> | SlotState<unknown>[]>> }
  | { readonly instanceId: string; readonly status: 'not-available'; readonly reason: string; readonly slots: null };

/** The answer of `GET /api/dashboards/:id/data`. */
export type DashboardDataResponse = {
  readonly dashboardId: string;
  /** The `updatedAt` of the dashboard that the server read: the editor uses the answer only for that version. */
  readonly updatedAt: string;
  /** `true` when the dashboard is the active dashboard: only then does the scheduler request its data. */
  readonly active: boolean;
  readonly instances: readonly ServerInstanceData[];
};

/** What the editor has from the server for the open dashboard. */
export type ServerData =
  | { readonly status: 'none' }
  | { readonly status: 'ok'; readonly updatedAt: string; readonly active: boolean; readonly instances: ReadonlyMap<string, ServerInstanceData> };

const NO_SERVER_DATA: ServerData = { status: 'none' };

export const serverDataOf = (response: DashboardDataResponse | null): ServerData =>
  response === null
    ? NO_SERVER_DATA
    : { status: 'ok', updatedAt: response.updatedAt, active: response.active, instances: new Map(response.instances.map((instance) => [instance.instanceId, instance])) };

/**
 * The server data only when it is for the saved version of the dashboard (`updatedAt`): after a
 * save, or a change by a different client, the old answer has the states of the old bindings.
 */
export const serverDataFor = (server: ServerData, savedUpdatedAt: string): ServerData =>
  server.status === 'ok' && server.updatedAt !== savedUpdatedAt ? NO_SERVER_DATA : server;

/** Where the state of a binding comes from. */
export type SlotSource = 'server' | 'unsaved' | 'inactive' | 'no-server-state';

export type SlotView = { readonly state: SlotState<unknown>; readonly source: SlotSource };

/**
 * The state of the instance that the canvas marks, `null` when it draws the widget with no
 * problem. `not-available`: the server does not draw the widget (for example a saved
 * `widgetVersion` above the version of the server registry), so the device shows the "not
 * available" tile.
 */
export type DataSummary = { readonly status: 'not-available' | 'error' | 'stale' | 'loading' | 'unbound'; readonly reason: string | null };

export type InstanceDataView = {
  /** The `data` of `renderWidget`: a slot with no binding has no entry, so the SDK makes it `unbound`. */
  readonly data: SlotData;
  /** The state of each binding of each slot, with its source, for the inspector. */
  readonly slots: Readonly<Record<string, SlotView | readonly SlotView[]>>;
  readonly summary: DataSummary | null;
};

type BindingItem = { readonly providerId: string };

const UNBOUND: SlotState<never> = { status: 'unbound' };

/**
 * A state from the server, checked at the edge: a value that does not validate against the
 * capability of this editor (for example an editor and a server of different versions) is an
 * `error` with the code `schema`, so the widget never gets data of a different shape.
 */
const checked = (state: SlotState<unknown>, slot: AnySlot): SlotState<unknown> => {
  switch (state.status) {
    case 'ok':
    case 'stale': {
      const parsed = slot.capability.data.safeParse(state.value);
      return parsed.success
        ? { ...state, value: parsed.data }
        : { status: 'error', error: { code: 'schema', message: 'The data of the server does not validate against the capability of this editor.' } };
    }
    case 'loading':
    case 'unbound':
    case 'error':
      return state;
    default:
      return { status: 'error', error: { code: 'unknown', message: 'The server gave a state that this editor does not know.' } };
  }
};

const sameJson = (a: unknown, b: unknown): boolean => canonicalJson(a ?? null) === canonicalJson(b ?? null);

const viewOf = (
  item: BindingItem | null,
  savedItem: BindingItem | null | undefined,
  serverState: SlotState<unknown> | undefined,
  slot: AnySlot,
  server: ServerData,
  ctx: Ctx,
): SlotView => {
  const local = item === null ? UNBOUND : localSlotState(item, slot, ctx);
  if (savedItem === undefined || !sameJson(item, savedItem)) return { state: local, source: 'unsaved' };
  if (server.status !== 'ok' || serverState === undefined) return { state: local, source: 'no-server-state' };
  const state = checked(serverState, slot);
  // The scheduler never requests the keys of a dashboard that is not active.
  if (state.status === 'loading' && !server.active) return { state: local, source: 'inactive' };
  return { state, source: 'server' };
};

/** The reason of a state: the code of the error, or `expired` for a value older than the `maxAgeMs` of the widget. */
export const reasonOf = (state: SlotState<unknown>): string | null => {
  if (state.status === 'error') return state.error.code;
  if (state.status === 'stale') return state.lastError?.code ?? 'expired';
  return null;
};

type Blocking = SlotState<unknown> & { readonly status: 'error' | 'unbound' | 'loading' };

/** The order of `renderWidget` (`packages/sdk/src/widget/render.ts`): error, then unbound, then loading; on a tie, the first slot. */
const blockingRank = { error: 0, unbound: 1, loading: 2 } as const;

const worstBlocking = (states: readonly Blocking[]): Blocking | undefined =>
  states.reduce<Blocking | undefined>((found, state) => (found === undefined || blockingRank[state.status] < blockingRank[found.status] ? state : found), undefined);

const isReady = (state: SlotState<unknown>): boolean => state.status === 'ok' || state.status === 'stale';

/** The state of a required slot that stops the render, as `renderWidget` finds it, or `undefined`. */
const blockingOf = (value: SlotState<unknown> | readonly SlotState<unknown>[]): Blocking | undefined => {
  if (Array.isArray(value)) {
    const items = value as readonly SlotState<unknown>[];
    if (items.length === 0) return UNBOUND;
    if (items.some(isReady)) return undefined;
    return worstBlocking(items as Blocking[]);
  }
  const single = value as SlotState<unknown>;
  return isReady(single) ? undefined : (single as Blocking);
};

/** The order of the states that do not stop the render: an error (of an optional slot or of one item of a list), then stale, then loading. */
const otherRank = { error: 0, stale: 1, loading: 2 } as const;

/**
 * The mark of the canvas. A required slot that stops the render wins, in the order of the SDK,
 * so the badge names the tile that the SDK draws. Else the worst state that the widget draws
 * with its data. An `unbound` that does not stop the render (an optional slot with no binding)
 * is not marked: the widget draws it on purpose.
 */
const summaryOf = (slots: readonly { readonly optional: boolean; readonly value: SlotState<unknown> | readonly SlotState<unknown>[] }[]): DataSummary | null => {
  const blocking = worstBlocking(
    slots.flatMap(({ optional, value }) => {
      if (optional) return [];
      const state = blockingOf(value);
      return state === undefined ? [] : [state];
    }),
  );
  if (blocking !== undefined) return { status: blocking.status, reason: reasonOf(blocking) };
  let worst: SlotState<unknown> & { status: 'error' | 'stale' | 'loading' } | null = null;
  for (const { value } of slots) {
    for (const state of Array.isArray(value) ? (value as readonly SlotState<unknown>[]) : [value as SlotState<unknown>]) {
      if (state.status === 'ok' || state.status === 'unbound') continue;
      if (worst === null || otherRank[state.status] < otherRank[worst.status]) worst = state;
    }
  }
  return worst === null ? null : { status: worst.status, reason: reasonOf(worst) };
};

/**
 * The data view of one instance. `saved` is the instance in the document of the last save (or
 * `undefined` for a new instance): the server knows only its bindings.
 */
export const instanceDataView = (instance: DraftInstance, saved: DraftInstance | undefined, widget: AnyWidget, server: ServerData, ctx: Ctx): InstanceDataView => {
  const entry = server.status === 'ok' ? server.instances.get(instance.key) : undefined;
  const serverSlots = entry?.status === 'available' ? entry.slots : undefined;
  const data: Record<string, SlotState<unknown> | SlotState<unknown>[]> = {};
  const slots: Record<string, SlotView | readonly SlotView[]> = {};
  // The value of each slot as `render` receives it, for the mark of the canvas.
  const drawn: { optional: boolean; value: SlotState<unknown> | readonly SlotState<unknown>[] }[] = [];
  for (const [name, slot] of Object.entries(widget.data)) {
    const binding = instance.bindings[name];
    const savedBinding = saved === undefined ? undefined : (saved.bindings[name] ?? null);
    const serverSlot = serverSlots?.[name];
    if (slot.many || Array.isArray(binding)) {
      const items = Array.isArray(binding) ? binding : [];
      const views = items.map((item, index) =>
        viewOf(item, Array.isArray(savedBinding) ? savedBinding[index] : undefined, Array.isArray(serverSlot) ? serverSlot[index] : undefined, slot, server, ctx),
      );
      if (Array.isArray(binding)) data[name] = views.map((view) => view.state);
      slots[name] = views;
      // The SDK keeps at most `max` items; an empty required list is `unbound`.
      const states = views.map((view) => view.state);
      drawn.push({ optional: slot.optional, value: slot.max === undefined ? states : states.slice(0, slot.max) });
      continue;
    }
    const item = binding ?? null;
    const view = viewOf(item, Array.isArray(savedBinding) ? undefined : savedBinding, Array.isArray(serverSlot) ? undefined : serverSlot, slot, server, ctx);
    if (item !== null) data[name] = view.state;
    slots[name] = view;
    drawn.push({ optional: slot.optional, value: item === null ? UNBOUND : view.state });
  }
  // The server does not draw a saved instance that it does not have (or has in an older version):
  // the device shows the "not available" tile, so the canvas tells it with the reason.
  const notAvailable =
    entry?.status === 'not-available' && saved !== undefined && saved.widgetType === instance.widgetType && saved.widgetVersion === instance.widgetVersion;
  const summary: DataSummary | null = notAvailable ? { status: 'not-available', reason: entry.reason } : summaryOf(drawn);
  return { data, slots, summary };
};

/**
 * `true` while a binding of the active dashboard has the state `loading` from the server. The
 * server publishes no event when the first request of a key fails (`loading` → `error`, card
 * 1.19), so the editor requests the data again while it waits (`createRecheck`).
 */
export const waitsForServer = (views: Iterable<InstanceDataView>): boolean => {
  for (const view of views) {
    for (const slot of Object.values(view.slots)) {
      const items: readonly SlotView[] = Array.isArray(slot) ? slot : [slot as SlotView];
      if (items.some((item) => item.source === 'server' && item.state.status === 'loading')) return true;
    }
  }
  return false;
};

const statusNames = { 'not-available': 'Not available', ok: 'OK', stale: 'Stale', error: 'Error', loading: 'Loading', unbound: 'Unbound' } as const;

/** The short text of the state of an instance on the canvas, for example "Error · upstream" or "Stale · expired". */
export const summaryLabel = (summary: DataSummary): string =>
  summary.reason === null ? statusNames[summary.status] : `${statusNames[summary.status]} · ${summary.reason}`;

/** The name of a state, for the inspector. */
export const statusName = (state: SlotState<unknown>): string => statusNames[state.status];
