import type { ProviderCatalog } from '@magicdashboard/core';
import type { AnyProvider } from '@magicdashboard/sdk/provider';
import type { AnyCapability, WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { CapabilityId, ProviderId } from '@magicdashboard/types';
import type { z } from 'zod';

/** The installed providers, as the parts of the server read them. */
export type ProviderSet = {
  readonly providers: readonly AnyProvider[];
  /** The catalog of `core`: does this provider give this capability? */
  readonly catalog: ProviderCatalog;
  providerOf(id: ProviderId): AnyProvider | undefined;
  /** The data schema of a capability that a provider gives, for the image cache. */
  dataSchemaOf(id: CapabilityId): z.ZodType | undefined;
};

/** The capabilities of all the slots of the widgets of the registry, one time each. */
export const capabilitiesOf = (registry: WidgetRegistry): AnyCapability[] => {
  const byId = new Map<string, AnyCapability>();
  for (const widget of registry.list()) for (const slot of Object.values(widget.data)) byId.set(slot.capability.id, slot.capability);
  return [...byId.values()];
};

/** Makes the lookups of a list of provider runtimes. A duplicate id is a programming error. */
export const createProviderSet = (providers: readonly AnyProvider[]): ProviderSet => {
  const byId = new Map<string, AnyProvider>();
  const capabilities = new Map<string, AnyCapability>();
  for (const provider of providers) {
    if (byId.has(provider.manifest.id)) throw new Error(`Two providers have the id ${provider.manifest.id}`);
    byId.set(provider.manifest.id, provider);
    for (const capability of provider.manifest.provides) capabilities.set(capability.id, capability);
  }
  return {
    providers,
    catalog: { provides: (providerId, capabilityId) => byId.get(providerId)?.manifest.provides.some((capability) => capability.id === capabilityId) ?? false },
    providerOf: (id) => byId.get(id),
    dataSchemaOf: (id) => capabilities.get(id)?.data,
  };
};
