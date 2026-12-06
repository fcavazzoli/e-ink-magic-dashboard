import { readInstance, type ProviderCatalog } from '@magicdashboard/core';
import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Dashboard, SnapshotKey } from '@magicdashboard/types';

/**
 * The smallest `freshness.maxAgeMs` of the widgets that use each key, in the given dashboards
 * (architecture §6, step 7). The keys come from `readInstance` (so from `snapshotKey`): an
 * `unbound` binding and a "not available" instance use no key. A key that no widget uses has
 * no entry. The caller chooses the dashboards (for example only the active one).
 */
export const smallestMaxAgeByKey = (
  dashboards: Iterable<Dashboard>,
  deps: { readonly registry: WidgetRegistry; readonly providers: ProviderCatalog },
): Map<SnapshotKey, number> => {
  const result = new Map<SnapshotKey, number>();
  for (const dashboard of dashboards) {
    for (const instance of dashboard.widgets) {
      const view = readInstance(instance, deps);
      if (view.status === 'not-available') continue;
      const { maxAgeMs } = view.widget.freshness;
      for (const slot of Object.values(view.slots)) {
        for (const usable of Array.isArray(slot) ? slot : [slot]) {
          if (usable === null) continue;
          const current = result.get(usable.key);
          if (current === undefined || maxAgeMs < current) result.set(usable.key, maxAgeMs);
        }
      }
    }
  }
  return result;
};
