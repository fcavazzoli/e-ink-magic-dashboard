import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { canonicalJson } from '@magicdashboard/capabilities';
import { readInstance, resolveSlots, validateDashboardWrite, type ProviderCatalog } from '@magicdashboard/core';
import type { DashboardSlots } from '@magicdashboard/renderer';
import { runProvider, type AnyProvider, type HttpClient, type Timers } from '@magicdashboard/sdk/provider';
import type { AnyCapability, WidgetRegistry } from '@magicdashboard/sdk/widget';
import { dashboardSchema, type Ctx, type Dashboard, type Snapshot, type SnapshotKey } from '@magicdashboard/types';

// The input of the benchmark of card 1.40: the example dashboard and its data from the mock
// providers and the system provider, without the network.

/** Reads and validates a dashboard file (the schema and the rules of a write). */
export const readBenchmarkDashboard = async (file: string, registry: WidgetRegistry): Promise<Dashboard> => {
  const dashboard = dashboardSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  const rules = validateDashboardWrite(dashboard, null, { registry });
  if (!rules.ok) throw new Error(`The dashboard ${file} is not valid: ${rules.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  return dashboard;
};

const catalogOf = (providers: readonly AnyProvider[]): ProviderCatalog => {
  const byId = new Map(providers.map((provider) => [provider.manifest.id as string, provider]));
  return { provides: (providerId, capabilityId) => byId.get(providerId)?.manifest.provides.some((cap) => cap.id === capabilityId) ?? false };
};

/** The benchmark has no network: the mock providers and the system provider never use `http`. */
const offlineHttp: HttpClient = {
  request: () => Promise.reject(new Error('the benchmark has no network')),
};

export type SlotsOptions = {
  readonly registry: WidgetRegistry;
  readonly providers: readonly AnyProvider[];
  readonly timers: Timers;
  readonly ctx: Ctx & { readonly now: Date };
};

/**
 * The resolved slots of a dashboard: each provider of a binding runs one time, and its data is
 * fresh at `ctx.now`. A provider that fails gives an error slot (the widget draws its error state).
 */
export const slotsOf = async (dashboard: Dashboard, options: SlotsOptions): Promise<DashboardSlots> => {
  const byId = new Map(options.providers.map((provider) => [provider.manifest.id as string, provider]));
  const providers = catalogOf(options.providers);
  const requests = new Map<SnapshotKey, { provider: AnyProvider; capability: AnyCapability; query: unknown }>();
  for (const instance of dashboard.widgets) {
    const view = readInstance(instance, { registry: options.registry, providers });
    if (view.status === 'not-available') continue;
    for (const [name, usable] of Object.entries(view.slots)) {
      const capability = view.widget.data[name]?.capability;
      if (capability === undefined) continue;
      for (const item of Array.isArray(usable) ? usable : [usable]) {
        if (item === null || requests.has(item.key)) continue;
        const provider = byId.get(item.binding.providerId);
        if (provider !== undefined) requests.set(item.key, { provider, capability, query: item.binding.query });
      }
    }
  }
  const at = options.ctx.now.toISOString();
  const snapshots = new Map<SnapshotKey, Snapshot>();
  for (const [key, { provider, capability, query }] of requests) {
    const result = await runProvider(provider, capability, { query, config: {}, http: offlineHttp, timers: options.timers });
    snapshots.set(key, {
      key,
      providerId: provider.manifest.id,
      capabilityId: capability.id,
      value: result.ok ? { data: result.data, dataHash: createHash('sha256').update(canonicalJson(result.data)).digest('hex'), observedAt: at, fetchedAt: at } : null,
      lastAttemptAt: at,
      lastError: result.ok ? null : result.error,
      seq: 1,
    });
  }
  return resolveSlots(dashboard, snapshots, { registry: options.registry, providers, ctx: options.ctx });
};
