import { snapshotKey } from '@magicdashboard/capabilities';
import type { AnySlot, AnyWidget, WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Binding, CapabilityId, ProviderId, SnapshotKey, WidgetInstance } from '@magicdashboard/types';

/**
 * The provider catalog: a port that `core` owns [PROPOSED, ADR-0018]. The composition root
 * makes it from the provider list and the mock providers (`mock:<capability>`), and injects
 * it. `core` never reads a provider id: only the catalog says what a provider provides.
 */
export type ProviderCatalog = { provides(providerId: ProviderId, capabilityId: CapabilityId): boolean };

/** Why the code cannot draw a saved instance (ADR-0011, "Removed or changed plugin"). */
export type NotAvailableReason = 'unknown-widget' | 'newer-version';

/** A binding that can be requested now, with the key of its snapshot. `null`: the slot item is `unbound`. */
export type UsableBinding = { readonly binding: Binding; readonly key: SnapshotKey } | null;

/** The bindings of one slot as the code can use them now: one item, or a list for a `many` slot. */
export type UsableSlot = UsableBinding | readonly UsableBinding[];

/** How the code sees one saved instance on read. It never changes the stored instance. */
export type InstanceView =
  | { readonly status: 'available'; readonly widget: AnyWidget; readonly slots: Readonly<Record<string, UsableSlot>> }
  | { readonly status: 'not-available'; readonly reason: NotAvailableReason };

/**
 * `unknown-widget` when the registry does not have `widgetType`; `newer-version` when the
 * saved `widgetVersion` is newer than the code. An older version is available: the migration
 * of card 1.14 runs before.
 */
export const availabilityOf = (
  instance: Pick<WidgetInstance, 'widgetType' | 'widgetVersion'>,
  registry: WidgetRegistry,
): { status: 'available'; widget: AnyWidget } | { status: 'not-available'; reason: NotAvailableReason } => {
  const widget = registry.get(instance.widgetType);
  if (widget === undefined) return { status: 'not-available', reason: 'unknown-widget' };
  if (instance.widgetVersion > widget.version) return { status: 'not-available', reason: 'newer-version' };
  return { status: 'available', widget };
};

/**
 * One binding on read. It is `unbound` (`null`) when the catalog says that the provider does
 * not provide the capability of the slot now (also when the provider does not exist), or
 * when its query does not validate against the capability now [PROPOSED, ADR-0018]. Only a
 * validation failure makes it `unbound`: an error of a capability (for example a query
 * `transform` that throws) is a bug, and it propagates.
 */
const usableBinding = (binding: Binding | null, slot: AnySlot, providers: ProviderCatalog): UsableBinding => {
  if (binding === null) return null;
  if (!providers.provides(binding.providerId, slot.capability.id)) return null;
  if (!slot.capability.query.safeParse(binding.query).success) return null;
  return { binding, key: snapshotKey(slot.capability, binding) };
};

/**
 * The bindings of one slot on read. A binding of the wrong shape (a list in a simple slot,
 * an item in a `many` slot) is `unbound`; a `many` slot keeps its first `max` items
 * [PROPOSED, ADR-0018]. A slot with no entry is `unbound` (a `many` slot: an empty list).
 */
const usableSlot = (value: WidgetInstance['bindings'][string] | undefined, slot: AnySlot, providers: ProviderCatalog): UsableSlot => {
  if (slot.many) {
    if (!Array.isArray(value)) return [];
    return value.slice(0, slot.max).map((binding) => usableBinding(binding, slot, providers));
  }
  if (value === undefined || Array.isArray(value)) return null;
  return usableBinding(value, slot, providers);
};

/**
 * How the code sees a saved instance (the read rules of ADR-0011). The scheduler and
 * `resolveSlots` use it. It does not throw for stored data that the code cannot use, and it
 * never changes the stored instance (an error of a capability propagates): a "not
 * available" instance and an `unbound` binding stay in the data on save and export.
 */
export const readInstance = (
  instance: WidgetInstance,
  deps: { readonly registry: WidgetRegistry; readonly providers: ProviderCatalog },
): InstanceView => {
  const availability = availabilityOf(instance, deps.registry);
  if (availability.status === 'not-available') return availability;
  const { widget } = availability;
  const slots = Object.fromEntries(
    Object.entries(widget.data).map(([name, slot]) => [name, usableSlot(instance.bindings[name], slot, deps.providers)]),
  );
  return { status: 'available', widget, slots };
};
