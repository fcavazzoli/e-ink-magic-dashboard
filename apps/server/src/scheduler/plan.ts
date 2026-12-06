import { readInstance, type ProviderCatalog } from '@magicdashboard/core';
import type { AnyCapability, ProviderQuota } from '@magicdashboard/sdk/manifest';
import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Binding, CapabilityId, ConnectionId, Dashboard, ProviderId, SnapshotKey } from '@magicdashboard/types';

/** Added to `minIntervalMs` of the display profile to get the margin of architecture §6, step 2 [PROPOSED, ADR-0018]. */
export const SCHEDULER_MARGIN_EXTRA_MS = 30_000;

/**
 * The shortest interval of a key. With a small `maxAgeMs` (less than the margin + this value),
 * `maxAgeMs − margin` is too small or negative: the key is requested each minute [PROPOSED, ADR-0018].
 */
export const SCHEDULER_MIN_INTERVAL_MS = 60_000;

/** The month of a `perMonth` quota: 31 days, the longest month, so the quota is never used up early [PROPOSED, ADR-0018]. */
export const QUOTA_MONTH_MS = 31 * 24 * 60 * 60 * 1000;

/** A key that the scheduler requests, with its interval. */
export type PlannedKey = {
  readonly key: SnapshotKey;
  readonly providerId: ProviderId;
  readonly connectionId: ConnectionId | undefined;
  readonly capability: AnyCapability;
  /** The query of one binding with this key (all the bindings with this key have the same query, after the defaults). */
  readonly query: Binding['query'];
  /** The smallest `freshness.maxAgeMs` of the widgets that use the key. */
  readonly maxAgeMs: number;
  /** `max(SCHEDULER_MIN_INTERVAL_MS, maxAgeMs − margin)`: the interval that keeps the data fresh. */
  readonly requestedIntervalMs: number;
  /** The interval that the scheduler uses: the requested one, or longer if the quota requires it. */
  readonly intervalMs: number;
};

/**
 * The quota made an interval longer than the freshness needs (architecture §6, step 2). The
 * API (card 1.25) gives the list as `schedule.warnings` of `GET /api/display/state` [PROPOSED, ADR-0018].
 */
export type ScheduleWarning = {
  readonly code: 'quota';
  readonly key: SnapshotKey;
  readonly providerId: ProviderId;
  readonly capabilityId: CapabilityId;
  readonly maxAgeMs: number;
  readonly requestedIntervalMs: number;
  readonly intervalMs: number;
};

export type SchedulePlan = {
  readonly keys: ReadonlyMap<SnapshotKey, PlannedKey>;
  readonly warnings: readonly ScheduleWarning[];
};

export type PlanDeps = {
  readonly registry: WidgetRegistry;
  readonly providers: ProviderCatalog;
  /** The `quota` of the manifest of a provider; `undefined` (a provider that is not installed) = no limit. */
  readonly quotaOf: (providerId: ProviderId) => ProviderQuota | undefined;
  /** `refreshPolicy.minIntervalMs` of the display profile (180 s on the HAT E). */
  readonly minIntervalMs: number;
};

/** The shortest time between two requests of one `(provider, connection)` that the quota permits; 0 = no limit. */
export const quotaSpacingMs = (quota: ProviderQuota | undefined): number =>
  Math.max(
    quota?.perMinute === undefined ? 0 : 60_000 / quota.perMinute,
    quota?.perMonth === undefined ? 0 : QUOTA_MONTH_MS / quota.perMonth,
  );

type FoundKey = { providerId: ProviderId; connectionId: ConnectionId | undefined; capability: AnyCapability; query: Binding['query']; maxAgeMs: number };

/**
 * The keys of the given dashboards, each with the smallest `maxAgeMs` of the widgets that use
 * it (architecture §6, steps 1 and 7). The keys come from `readInstance`: an `unbound` binding
 * and a "not available" instance have no key.
 */
const collectKeys = (dashboards: Iterable<Dashboard>, deps: Pick<PlanDeps, 'registry' | 'providers'>): Map<SnapshotKey, FoundKey> => {
  const found = new Map<SnapshotKey, FoundKey>();
  for (const dashboard of dashboards) {
    for (const instance of dashboard.widgets) {
      const view = readInstance(instance, deps);
      if (view.status === 'not-available') continue;
      const { maxAgeMs } = view.widget.freshness;
      for (const [name, slot] of Object.entries(view.slots)) {
        const capability = view.widget.data[name]?.capability;
        if (capability === undefined) continue;
        for (const usable of Array.isArray(slot) ? slot : [slot]) {
          if (usable === null) continue;
          const current = found.get(usable.key);
          if (current === undefined) {
            const { providerId, connectionId, query } = usable.binding;
            found.set(usable.key, { providerId, connectionId, capability, query, maxAgeMs });
          } else if (maxAgeMs < current.maxAgeMs) current.maxAgeMs = maxAgeMs;
        }
      }
    }
  }
  return found;
};

/**
 * The keys of the given dashboards and their intervals (architecture §6, steps 1 to 3):
 * - the keys come from `readInstance` (an `unbound` binding and a "not available" instance have no key);
 * - two widgets with the same key give one key, with the smallest `maxAgeMs`;
 * - interval = `max(quota interval, max(SCHEDULER_MIN_INTERVAL_MS, maxAgeMs − margin))`, with
 *   margin = `minIntervalMs` + `SCHEDULER_MARGIN_EXTRA_MS`;
 * - the quota is for each `(provider, connection)`: its keys share it, so the quota interval of
 *   each key is the spacing of the quota × the number of keys of that `(provider, connection)`
 *   in `quotaDashboards` (all the dashboards). The keys of the inactive dashboards also count:
 *   a key that was requested on a dashboard that was active before stays in the quota, so a
 *   change of the active dashboard cannot make the requests more frequent than the quota.
 * The caller gives in `dashboards` only the dashboards to request (the scheduler gives the
 * active one), and in `quotaDashboards` all the dashboards (default: `dashboards`).
 */
export const planKeys = (dashboards: Iterable<Dashboard>, deps: PlanDeps, quotaDashboards?: Iterable<Dashboard>): SchedulePlan => {
  const found = collectKeys(dashboards, deps);
  const quotaKeys = quotaDashboards === undefined ? found : new Map([...collectKeys(quotaDashboards, deps), ...found]);

  const groupOf = (providerId: ProviderId, connectionId: ConnectionId | undefined) => JSON.stringify([providerId, connectionId ?? null]);
  const groupSize = new Map<string, number>();
  for (const item of quotaKeys.values()) {
    const group = groupOf(item.providerId, item.connectionId);
    groupSize.set(group, (groupSize.get(group) ?? 0) + 1);
  }

  const margin = deps.minIntervalMs + SCHEDULER_MARGIN_EXTRA_MS;
  const keys = new Map<SnapshotKey, PlannedKey>();
  const warnings: ScheduleWarning[] = [];
  for (const [key, item] of found) {
    const requestedIntervalMs = Math.max(SCHEDULER_MIN_INTERVAL_MS, item.maxAgeMs - margin);
    const quotaIntervalMs = Math.ceil(quotaSpacingMs(deps.quotaOf(item.providerId)) * (groupSize.get(groupOf(item.providerId, item.connectionId)) ?? 1));
    const intervalMs = Math.max(requestedIntervalMs, quotaIntervalMs);
    keys.set(key, { key, ...item, requestedIntervalMs, intervalMs });
    if (quotaIntervalMs > requestedIntervalMs) {
      warnings.push({ code: 'quota', key, providerId: item.providerId, capabilityId: item.capability.id, maxAgeMs: item.maxAgeMs, requestedIntervalMs, intervalMs });
    }
  }
  return { keys, warnings };
};
