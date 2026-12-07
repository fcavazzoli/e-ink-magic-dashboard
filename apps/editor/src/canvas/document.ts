import { canonicalJson } from '@magicdashboard/capabilities';
import type { AnySlot, AnyWidget } from '@magicdashboard/sdk/widget';
import type { Binding, Dashboard, DashboardWrite, WidgetInstanceInput } from '@magicdashboard/types';

import { authReason, type ProviderEntry } from '../providers/provider-options';

/**
 * The dashboard as the editor changes it (card 1.29). Each change makes a new immutable document:
 * the undo history keeps the old ones (architecture §6, "Editing"). The functions here are pure,
 * so the tests use them without a browser.
 */

/** The size of the canvas of each dashboard (`dashboardSchema`). */
export const CANVAS_WIDTH = 800;
export const CANVAS_HEIGHT = 480;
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

/** The layout of a box after a move: it stays inside the canvas. */
export const movedLayout = (layout: Layout, to: { x: number; y: number }): Layout => ({
  ...layout,
  x: clamp(to.x, 0, CANVAS_WIDTH - layout.w),
  y: clamp(to.y, 0, CANVAS_HEIGHT - layout.h),
});

/** The layout of a box after a resize: inside `size.min`..`size.max` of the widget and inside the canvas. */
export const resizedLayout = (layout: Layout, widget: Pick<AnyWidget, 'size'>, to: { w: number; h: number }): Layout => {
  const { min, max } = widget.size;
  return {
    ...layout,
    w: clamp(to.w, min.w, Math.max(min.w, Math.min(max.w, CANVAS_WIDTH - layout.x))),
    h: clamp(to.h, min.h, Math.max(min.h, Math.min(max.h, CANVAS_HEIGHT - layout.y))),
  };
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
 * Adds a new instance of `widget` at the top left, with its default size (inside the canvas), on
 * a layer above all the other widgets, with the default configuration and each slot bound to
 * its default provider (`defaultBinding`).
 */
export const addInstance = (document: EditorDocument, widget: AnyWidget, key: string, providers: readonly ProviderEntry[] | null = null): EditorDocument => {
  const top = document.widgets.reduce((highest, instance) => Math.max(highest, instance.layout.zIndex + 1), MIN_LAYER);
  const size = resizedLayout({ x: 0, y: 0, w: widget.size.default.w, h: widget.size.default.h, zIndex: 0 }, widget, widget.size.default);
  const instance: DraftInstance = {
    key,
    widgetType: widget.id,
    widgetVersion: widget.version,
    layout: { ...size, zIndex: Math.min(top, MAX_LAYER) },
    config: widget.config.parse({}) as Record<string, unknown>,
    bindings: Object.fromEntries(Object.entries(widget.data).map(([name, slot]) => [name, defaultBinding(slot, providers)])),
  };
  return { ...document, widgets: [...document.widgets, instance] };
};

/** Moves the box of an instance. The same document if nothing changes (no history entry). */
export const moveInstance = (document: EditorDocument, key: string, to: { x: number; y: number }): EditorDocument =>
  replace(document, key, (instance) => withLayout(instance, movedLayout(instance.layout, to)));

/** Resizes the box of an instance, inside the limits of its widget. */
export const resizeInstance = (document: EditorDocument, key: string, widget: Pick<AnyWidget, 'size'>, to: { w: number; h: number }): EditorDocument =>
  replace(document, key, (instance) => withLayout(instance, resizedLayout(instance.layout, widget, to)));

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
