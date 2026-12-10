import { canonicalJson } from '@magicdashboard/capabilities';
import type { AnySlot, AnyWidget } from '@magicdashboard/sdk/widget';
import { PANEL_HEIGHT, PANEL_WIDTH, PASTEBOARD, isOnPanel, isOnPasteboard, type Binding, type Dashboard, type DashboardWrite, type WidgetInstanceInput } from '@magicdashboard/types';

import { authReason, type ProviderEntry } from '../providers/provider-options';

/**
 * The dashboard as the editor changes it (card 1.29). Each change makes a new immutable document:
 * the undo history keeps the old ones (architecture §6, "Editing"). The functions here are pure,
 * so the tests use them without a browser.
 */

/** The size of the frame of the panel (`dashboardSchema`). */
export const CANVAS_WIDTH = PANEL_WIDTH;
export const CANVAS_HEIGHT = PANEL_HEIGHT;
/** The limits of `layout.zIndex` (`widgetInstanceSchema`). */
export const MIN_LAYER = 0;
export const MAX_LAYER = 999;

export type Layout = WidgetInstanceInput['layout'];

/**
 * One widget instance in the editor. `key` identifies it in the editor only (selection, drag,
 * React key) and never goes to the server: it is the `instanceId` of a saved instance, or a
 * temporary `new-<n>` for an instance that the server did not save yet. The server gives the
 * `instanceId` of a new instance on save (card 1.29).
 */
export type DraftInstance = Readonly<WidgetInstanceInput> & { readonly key: string };

export type EditorDocument = {
  readonly name: string;
  readonly canvas: Dashboard['canvas'];
  readonly widgets: readonly DraftInstance[];
};

export const fromDashboard = (dashboard: Dashboard): EditorDocument => ({
  name: dashboard.name,
  canvas: dashboard.canvas,
  widgets: dashboard.widgets.map((instance) => ({ ...instance, key: instance.instanceId })),
});

/** The most characters of a dashboard name (the `name` of `dashboardSchema`). */
export const MAX_NAME_LENGTH = 80;

/**
 * A new name for the dashboard, without the spaces at the start and the end. The same document
 * (no history entry) for an empty name, a name longer than `MAX_NAME_LENGTH` or the same name.
 */
export const renameDocument = (document: EditorDocument, name: string): EditorDocument => {
  const trimmed = name.trim();
  return trimmed === '' || trimmed.length > MAX_NAME_LENGTH || trimmed === document.name ? document : { ...document, name: trimmed };
};

/** The body of `PUT /api/dashboards/:id`: without the editor keys. A new instance has no `instanceId`. */
export const toWriteBody = (document: EditorDocument): DashboardWrite => ({
  schemaVersion: 1,
  name: document.name,
  canvas: document.canvas,
  widgets: document.widgets.map((draft) => {
    const instance: Partial<Record<keyof DraftInstance, unknown>> = { ...draft };
    delete instance.key;
    return instance as WidgetInstanceInput;
  }),
});

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(Math.round(value), min), max);

/**
 * The provider of the default binding of a slot of the capability `capabilityId`: the first
 * installed provider (in the order of `GET /api/providers`) that gives the capability, is not a
 * mock and needs no credential; `null` when there is none, or while the list loads.
 */
export const defaultProviderOf = (capabilityId: string, providers: readonly ProviderEntry[] | null): string | null =>
  (providers ?? []).find((provider) => !provider.id.startsWith('mock:') && provider.capabilities.includes(capabilityId) && authReason(provider.auth) === null)?.id ?? null;

/**
 * The default binding of a slot of a new instance [PROPOSED, ADR-0018, row "Default binding"]:
 * a real provider of its capability that needs no credential (`defaultProviderOf`), else the mock
 * provider of the capability; with the example query of the capability (or `{}`). So the widget
 * shows real data when the server has a provider for it, and the example data when it has none.
 * A `many` slot gets a list of one.
 */
export const defaultBinding = (slot: AnySlot, providers: readonly ProviderEntry[] | null = null): Binding | Binding[] => {
  const providerId = defaultProviderOf(slot.capability.id, providers) ?? `mock:${slot.capability.id}`;
  const binding: Binding = { providerId: providerId as Binding['providerId'], query: { ...(slot.capability.examples.query ?? {}) } };
  return slot.many ? [binding] : binding;
};

/**
 * The grid of the canvas [PROPOSED, ADR-0024, replaces the 80 px cells of ADR-0023]: 20 × 20 px
 * cells, so a widget can have almost any place and size. 20 divides 80, so a layout on the old grid
 * stays on this grid. Each box starts on a cell and has a whole number of cells.
 *
 * The pasteboard [PROPOSED, ADR-0026]: the frame of the panel (40 × 24 cells at 0, 0) is in the
 * middle of a larger pasteboard, as the canvas of a design tool. A box can go anywhere on the
 * pasteboard. Only a box that is fully inside the frame is on the panel, and two boxes on the panel
 * never overlap (ADR-0023); a box on the pasteboard can overlap any box. All the functions that
 * change a layout go through these rules, so a drag, a typed value and a new widget obey them the
 * same way.
 */
export const GRID_CELL = 20;
export const GRID_COLUMNS = CANVAS_WIDTH / GRID_CELL;
export const GRID_ROWS = CANVAS_HEIGHT / GRID_CELL;

/** The number of cells (columns or rows) that a widget can have on one axis: from its `size.min` to its `size.max`. */
export type SpanRange = { readonly min: number; readonly max: number };

/**
 * The spans of a widget: the fewest cells that hold `size.min`, and the most cells that stay inside
 * `size.max` and the canvas (never fewer than the minimum).
 */
export const spansOf = (widget: Pick<AnyWidget, 'size'>): { cols: SpanRange; rows: SpanRange } => {
  const range = (min: number, max: number, cells: number): SpanRange => {
    const low = Math.min(cells, Math.max(1, Math.ceil(min / GRID_CELL)));
    return { min: low, max: Math.max(low, Math.min(cells, Math.floor(max / GRID_CELL))) };
  };
  return { cols: range(widget.size.min.w, widget.size.max.w, GRID_COLUMNS), rows: range(widget.size.min.h, widget.size.max.h, GRID_ROWS) };
};

/** `true` when the two boxes share at least one pixel. */
export const overlaps = (a: Pick<Layout, 'x' | 'y' | 'w' | 'h'>, b: Pick<Layout, 'x' | 'y' | 'w' | 'h'>): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * `true` when the box can go there: on the pasteboard, and, when it is on the panel, over no other
 * box on the panel than `except`. Off the panel, boxes can overlap.
 */
export const isFree = (document: EditorDocument, box: Pick<Layout, 'x' | 'y' | 'w' | 'h'>, except: string | null): boolean =>
  isOnPasteboard(box) &&
  (!isOnPanel(box) || document.widgets.every((instance) => instance.key === except || !isOnPanel(instance.layout) || !overlaps(instance.layout, box)));


const snap = (value: number): number => Math.round(value / GRID_CELL) * GRID_CELL;

/** The layout of a box after a move: on the nearest cell, on the pasteboard. The size does not change. */
export const movedLayout = (layout: Layout, to: { x: number; y: number }): Layout => ({
  ...layout,
  x: clamp(snap(to.x), PASTEBOARD.minX, Math.max(PASTEBOARD.minX, PASTEBOARD.maxX - layout.w)),
  y: clamp(snap(to.y), PASTEBOARD.minY, Math.max(PASTEBOARD.minY, PASTEBOARD.maxY - layout.h)),
});

/** The edge or the corner of a box that a resize moves, by compass direction (`se` is the bottom-right corner). */
export const resizeEdges = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const;
export type ResizeEdge = (typeof resizeEdges)[number];

/**
 * One axis of a resize: the new start and end of a box that goes from `start` to `end`, when the
 * edges in `moves` go by `delta`. Each edge goes to a cell; the length stays inside `min..max`
 * and the box stays inside `low..high` (the pasteboard); the edge that does not move stays where it is.
 */
const resizedAxis = (start: number, end: number, delta: number, moves: { start: boolean; end: boolean }, min: number, max: number, low: number, high: number): [number, number] => {
  let from = clamp(snap(start), low, Math.max(low, high - min));
  let to = Math.max(from + min, snap(end));
  if (moves.start) from = clamp(snap(start + delta), Math.max(low, to - max), Math.max(low, to - min));
  if (moves.end) to = clamp(snap(end + delta), from + min, Math.max(from + min, Math.min(high, from + max)));
  return [from, to];
};

/**
 * The layout of a box after a resize by one edge or one corner (`edge`) by `delta` px: each edge
 * that moves goes to a whole cell, the size stays inside the spans of the widget and the box stays
 * on the pasteboard; the opposite edge does not move. The start of a box that is not on a cell
 * (a layout that was saved before the grid) moves to its nearest cell.
 */
export const resizedFrom = (layout: Layout, widget: Pick<AnyWidget, 'size'>, edge: ResizeEdge, delta: { dx: number; dy: number }): Layout => {
  const { cols, rows } = spansOf(widget);
  const [x, right] = resizedAxis(layout.x, layout.x + layout.w, delta.dx, { start: edge.includes('w'), end: edge.includes('e') }, cols.min * GRID_CELL, cols.max * GRID_CELL, PASTEBOARD.minX, PASTEBOARD.maxX);
  const [y, bottom] = resizedAxis(layout.y, layout.y + layout.h, delta.dy, { start: edge.includes('n'), end: edge.includes('s') }, rows.min * GRID_CELL, rows.max * GRID_CELL, PASTEBOARD.minY, PASTEBOARD.maxY);
  return { ...layout, x, y, w: right - x, h: bottom - y };
};

/**
 * The layout of a box after a resize to `to` (a typed width or height): the bottom-right corner
 * moves, as `resizedFrom` with the edge `se`.
 */
export const resizedLayout = (layout: Layout, widget: Pick<AnyWidget, 'size'>, to: { w: number; h: number }): Layout =>
  resizedFrom(layout, widget, 'se', { dx: to.w - layout.w, dy: to.h - layout.h });

/**
 * The first free place for a box of `cols` × `rows` cells, row by row from the top left; `null`
 * when the grid has no free place of that size.
 */
const firstFreeAt = (document: EditorDocument, cols: number, rows: number): Layout | null => {
  const w = cols * GRID_CELL;
  const h = rows * GRID_CELL;
  for (let y = 0; y + h <= CANVAS_HEIGHT; y += GRID_CELL) {
    for (let x = 0; x + w <= CANVAS_WIDTH; x += GRID_CELL) {
      if (isFree(document, { x, y, w, h }, null)) return { x, y, w, h, zIndex: 0 };
    }
  }
  return null;
};

/** The default size of a new instance of `widget`, in whole cells. */
export const defaultSizeOf = (widget: Pick<AnyWidget, 'size'>): { w: number; h: number } => {
  const { cols, rows } = spansOf(widget);
  return {
    w: clamp(Math.round(widget.size.default.w / GRID_CELL), cols.min, cols.max) * GRID_CELL,
    h: clamp(Math.round(widget.size.default.h / GRID_CELL), rows.min, rows.max) * GRID_CELL,
  };
};

/**
 * A place on the pasteboard beside the frame, with its default size, that no box covers: the
 * columns right of the frame, from the top, then the rows under it. Off the panel, boxes can
 * overlap, so the last place is the top right of the pasteboard when all are covered.
 */
const besideTheFrame = (document: EditorDocument, w: number, h: number): Layout => {
  const gap = 2 * GRID_CELL;
  const covered = (box: Pick<Layout, 'x' | 'y' | 'w' | 'h'>) => document.widgets.some((instance) => overlaps(instance.layout, box));
  for (let x = CANVAS_WIDTH + gap; x + w <= PASTEBOARD.maxX; x += GRID_CELL) {
    for (let y = 0; y + h <= PASTEBOARD.maxY; y += GRID_CELL) if (!covered({ x, y, w, h })) return { x, y, w, h, zIndex: 0 };
  }
  for (let y = CANVAS_HEIGHT + gap; y + h <= PASTEBOARD.maxY; y += GRID_CELL) {
    for (let x = 0; x + w <= CANVAS_WIDTH; x += GRID_CELL) if (!covered({ x, y, w, h })) return { x, y, w, h, zIndex: 0 };
  }
  return { x: CANVAS_WIDTH + gap, y: 0, w, h, zIndex: 0 };
};

/**
 * The place of a new instance of `widget`: the first free place on the panel with its default size
 * (in cells), else the first free place on the panel with its minimum size, else a place on the
 * pasteboard beside the frame with its default size (ADR-0026). There is always a place.
 */
export const placeFor = (document: EditorDocument, widget: Pick<AnyWidget, 'size'>): Layout => {
  const { cols, rows } = spansOf(widget);
  const size = defaultSizeOf(widget);
  return firstFreeAt(document, size.w / GRID_CELL, size.h / GRID_CELL) ?? firstFreeAt(document, cols.min, rows.min) ?? besideTheFrame(document, size.w, size.h);
};

/**
 * The place of a new instance of `widget` that the user drops on the pasteboard with its center at
 * `center` (pasteboard coordinates of the panel): its default size, on the nearest cells, inside
 * the pasteboard. `null` when the place is not free (over a box on the panel).
 */
export const dropPlaceFor = (document: EditorDocument, widget: Pick<AnyWidget, 'size'>, center: { x: number; y: number }): Layout | null => {
  const { w, h } = defaultSizeOf(widget);
  const layout = movedLayout({ x: 0, y: 0, w, h, zIndex: 0 }, { x: center.x - w / 2, y: center.y - h / 2 });
  return isFree(document, layout, null) ? layout : null;
};

const replace = (document: EditorDocument, key: string, change: (instance: DraftInstance) => DraftInstance): EditorDocument => {
  let changed = false;
  const widgets = document.widgets.map((instance) => {
    if (instance.key !== key) return instance;
    const next = change(instance);
    if (next !== instance) changed = true;
    return next;
  });
  return changed ? { ...document, widgets } : document;
};

const sameLayout = (a: Layout, b: Layout): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.zIndex === b.zIndex;

const withLayout = (instance: DraftInstance, layout: Layout): DraftInstance => (sameLayout(instance.layout, layout) ? instance : { ...instance, layout });

/**
 * Adds a new instance of `widget` at `at` (a drop on the pasteboard, `dropPlaceFor`) or else at
 * the first free place (`placeFor`), on a layer above all the other widgets, with the default
 * configuration and each slot bound to its default provider (`defaultBinding`). The same document
 * (no history entry) when `at` is not free.
 */
export const addInstance = (document: EditorDocument, widget: AnyWidget, key: string, providers: readonly ProviderEntry[] | null = null, at: Layout | null = null): EditorDocument => {
  if (at !== null && !isFree(document, at, null)) return document;
  const place = at ?? placeFor(document, widget);
  const top = document.widgets.reduce((highest, instance) => Math.max(highest, instance.layout.zIndex + 1), MIN_LAYER);
  const instance: DraftInstance = {
    key,
    widgetType: widget.id,
    widgetVersion: widget.version,
    layout: { ...place, zIndex: Math.min(top, MAX_LAYER) },
    config: widget.config.parse({}) as Record<string, unknown>,
    bindings: Object.fromEntries(Object.entries(widget.data).map(([name, slot]) => [name, defaultBinding(slot, providers)])),
  };
  return { ...document, widgets: [...document.widgets, instance] };
};

/**
 * Adds a copy of the instance `key` [PROPOSED, ADR-0029]: the same widget, size, configuration and
 * bindings, under the key `copyKey`, on a layer above all the other widgets. Its place: right of
 * the original, else under it, when that place is free on the panel; else the first free place on
 * the panel with the same size; else beside the frame. The same document when `key` is not in it.
 */
export const duplicateInstance = (document: EditorDocument, key: string, copyKey: string): EditorDocument => {
  const source = document.widgets.find((instance) => instance.key === key);
  if (source === undefined) return document;
  const { x, y, w, h } = source.layout;
  const near = [
    { x: x + w, y, w, h, zIndex: 0 },
    { x, y: y + h, w, h, zIndex: 0 },
  ].find((box) => isOnPanel(box) && isFree(document, box, null));
  const place = near ?? firstFreeAt(document, w / GRID_CELL, h / GRID_CELL) ?? besideTheFrame(document, w, h);
  const top = document.widgets.reduce((highest, instance) => Math.max(highest, instance.layout.zIndex + 1), MIN_LAYER);
  const copy: DraftInstance = {
    key: copyKey,
    widgetType: source.widgetType,
    widgetVersion: source.widgetVersion,
    layout: { ...place, zIndex: Math.min(top, MAX_LAYER) },
    config: structuredClone(source.config),
    bindings: structuredClone(source.bindings),
  };
  return { ...document, widgets: [...document.widgets, copy] };
};

/** The new layout when it is free (`isFree`), else the old one: a box never moves onto a different box. */
const ifFree = (document: EditorDocument, instance: DraftInstance, layout: Layout): Layout =>
  isFree(document, layout, instance.key) ? layout : instance.layout;

/**
 * Moves the box of an instance to the nearest cell. The same document (no history entry) if
 * nothing changes, or if the box would cover a different box.
 */
export const moveInstance = (document: EditorDocument, key: string, to: { x: number; y: number }): EditorDocument =>
  replace(document, key, (instance) => withLayout(instance, ifFree(document, instance, movedLayout(instance.layout, to))));

/**
 * Resizes the box of an instance to whole cells, inside the spans of its widget. The same document
 * (no history entry) if nothing changes, or if the box would cover a different box.
 */
export const resizeInstance = (document: EditorDocument, key: string, widget: Pick<AnyWidget, 'size'>, to: { w: number; h: number }): EditorDocument =>
  replace(document, key, (instance) => withLayout(instance, ifFree(document, instance, resizedLayout(instance.layout, widget, to))));

/** Resizes the box of an instance by one edge or one corner (`resizedFrom`). The same document if nothing changes, or if the box would cover a different box. */
export const resizeInstanceFrom = (document: EditorDocument, key: string, widget: Pick<AnyWidget, 'size'>, edge: ResizeEdge, delta: { dx: number; dy: number }): EditorDocument =>
  replace(document, key, (instance) => withLayout(instance, ifFree(document, instance, resizedFrom(instance.layout, widget, edge, delta))));

/** Puts an instance on a layer (`zIndex`, 0..999). A higher layer is drawn on top. */
export const setLayer = (document: EditorDocument, key: string, zIndex: number): EditorDocument =>
  replace(document, key, (instance) => withLayout(instance, { ...instance.layout, zIndex: clamp(zIndex, MIN_LAYER, MAX_LAYER) }));

export const removeInstance = (document: EditorDocument, key: string): EditorDocument => {
  const widgets = document.widgets.filter((instance) => instance.key !== key);
  return widgets.length === document.widgets.length ? document : { ...document, widgets };
};

/** `true` when two JSON values are equal (the order of the keys does not count). */
const sameJson = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);

/**
 * Replaces the configuration of an instance (card 1.30). The editor gives only a value that the
 * Zod schema of the widget accepts. The same document if the value does not change (no history
 * entry): rjsf can give the value again with its defaults when it draws the form.
 */
export const setConfig = (document: EditorDocument, key: string, config: Record<string, unknown>): EditorDocument =>
  replace(document, key, (instance) => (sameJson(instance.config, config) ? instance : { ...instance, config }));

/**
 * Replaces the query of the binding of one slot (card 1.30); `index` is the item of a `many`
 * slot (a list of bindings), `null` for a slot with one binding. The provider stays. The same
 * document if the query does not change, or if the slot has no such binding.
 */
export const setQuery = (document: EditorDocument, key: string, slot: string, index: number | null, query: Record<string, unknown>): EditorDocument =>
  replace(document, key, (instance) => {
    const current = instance.bindings[slot];
    if (current === undefined || current === null) return instance;
    if (Array.isArray(current)) {
      const item = index === null ? undefined : current[index];
      if (item === undefined || sameJson(item.query, query)) return instance;
      return { ...instance, bindings: { ...instance.bindings, [slot]: current.map((binding, at) => (at === index ? { ...binding, query } : binding)) } };
    }
    if (index !== null || sameJson(current.query, query)) return instance;
    return { ...instance, bindings: { ...instance.bindings, [slot]: { ...current, query } } };
  });

type BoundItem = Exclude<NonNullable<DraftInstance['bindings'][string]>, readonly unknown[]>;

/**
 * The binding of one slot with a new provider (card 1.31) [PROPOSED, ADR-0018, row "Editor
 * provider selector"]. The query stays: it belongs to the capability of the slot, not to the
 * provider, and each provider of the selector provides that capability, so the query is still
 * valid. The `connectionId` goes: a connection belongs to one provider (ADR-0006).
 */
const withProvider = (binding: BoundItem, providerId: string): BoundItem => {
  const next: Partial<BoundItem> = { ...binding, providerId: providerId as BoundItem['providerId'] };
  delete next.connectionId;
  return next as BoundItem;
};

/**
 * Binds one slot to a different provider (card 1.31); `index` is the item of a `many` slot, else
 * `null`. The same document (no history entry) if the provider does not change, or if the slot has
 * no such binding: an unbound slot stays unbound.
 */
export const setProvider = (document: EditorDocument, key: string, slot: string, index: number | null, providerId: string): EditorDocument =>
  replace(document, key, (instance) => {
    const current = instance.bindings[slot];
    if (current === undefined || current === null) return instance;
    if (Array.isArray(current)) {
      const item = index === null ? undefined : current[index];
      if (item === undefined || item.providerId === providerId) return instance;
      return { ...instance, bindings: { ...instance.bindings, [slot]: current.map((binding, at) => (at === index ? withProvider(binding, providerId) : binding)) } };
    }
    if (index !== null || current.providerId === providerId) return instance;
    return { ...instance, bindings: { ...instance.bindings, [slot]: withProvider(current, providerId) } };
  });

/**
 * Adds one binding at the end of a `many` slot [PROPOSED, ADR-0025]: the provider of the last item
 * (so a list of quotes stays on one provider), or the default provider of a new slot, with the
 * example query of the capability. The same document (no history entry) when the slot is not
 * `many` or already has `max` items.
 */
export const addBindingItem = (document: EditorDocument, key: string, name: string, slot: AnySlot, providers: readonly ProviderEntry[] | null): EditorDocument =>
  replace(document, key, (instance) => {
    if (!slot.many) return instance;
    const current = instance.bindings[name];
    const items: readonly BoundItem[] = Array.isArray(current) ? current : [];
    if (slot.max !== undefined && items.length >= slot.max) return instance;
    const [fresh] = defaultBinding(slot, providers) as Binding[];
    const last = items.at(-1);
    const query = { ...(fresh as Binding).query };
    const item: BoundItem =
      last === undefined
        ? (fresh as BoundItem)
        : ({ providerId: last.providerId, query, ...(last.connectionId === undefined ? {} : { connectionId: last.connectionId }) } as BoundItem);
    return { ...instance, bindings: { ...instance.bindings, [name]: [...items, item] } };
  });

/**
 * Removes the item `index` of a `many` slot [PROPOSED, ADR-0025]. A list can become empty: the
 * widget then shows its "unbound" tile. The same document when the slot has no such item.
 */
export const removeBindingItem = (document: EditorDocument, key: string, name: string, index: number): EditorDocument =>
  replace(document, key, (instance) => {
    const current = instance.bindings[name];
    if (!Array.isArray(current) || index < 0 || index >= current.length) return instance;
    return { ...instance, bindings: { ...instance.bindings, [name]: current.filter((_, at) => at !== index) } };
  });

/** `true` for an example provider (`mock:<capability>` or `mock:<capability>:<variant>`): it shows fixed example data, also on the panel. */
export const isMockProvider = (providerId: string): boolean => providerId.startsWith('mock:');

type WithBindings = { readonly bindings: WidgetInstanceInput['bindings'] };

const boundItems = (instance: WithBindings): BoundItem[] =>
  Object.values(instance.bindings).flatMap((binding) => (binding === undefined || binding === null ? [] : Array.isArray(binding) ? binding : [binding as BoundItem]));

/** The real provider that replaces the example provider of `binding`; `null` when the binding is real or no real provider fits. */
const realProviderFor = (binding: BoundItem, providers: readonly ProviderEntry[] | null): string | null =>
  isMockProvider(binding.providerId) ? defaultProviderOf(binding.providerId.split(':')[1] ?? '', providers) : null;

/** The number of widget instances with at least one binding to an example provider. */
export const exampleDataCount = (widgets: readonly WithBindings[]): number =>
  widgets.filter((instance) => boundItems(instance).some((binding) => isMockProvider(binding.providerId))).length;

/**
 * Each binding to an example provider goes to the real provider of its capability that needs no
 * credential (`defaultProviderOf`), with the same query. A binding with no such provider stays.
 * The same document when nothing changes.
 */
export const withRealProviders = (document: EditorDocument, providers: readonly ProviderEntry[] | null): EditorDocument => {
  const swap = (binding: BoundItem): BoundItem => {
    const real = realProviderFor(binding, providers);
    return real === null ? binding : withProvider(binding, real);
  };
  let changed = false;
  const widgets = document.widgets.map((instance) => {
    if (!boundItems(instance).some((binding) => realProviderFor(binding, providers) !== null)) return instance;
    changed = true;
    const bindings = Object.fromEntries(
      Object.entries(instance.bindings).map(([slot, binding]) => [slot, binding === undefined || binding === null ? binding : Array.isArray(binding) ? binding.map(swap) : swap(binding as BoundItem)]),
    );
    return { ...instance, bindings: bindings as DraftInstance['bindings'] };
  });
  return changed ? { ...document, widgets } : document;
};
