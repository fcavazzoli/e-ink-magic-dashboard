import type { WidgetRegistry } from '@magicdashboard/sdk/widget';

import { openJsonStore } from '../store/json-store.js';
import type { LastRefresh } from '../store/repositories.js';

/**
 * The `last-refresh.json` of the server data folder, through the JSON store of the server (card
 * 1.14): the store writes `meta.json` in a new data folder, so the server can start after a panel
 * check on an empty folder, and it refuses a store that the server would refuse. The store opens
 * at the first `get()` or `set()`, so only after the panel check holds the SPI lock (the open can
 * migrate files).
 */
export const storeLastRefresh = (options: { dataDir: string; widgets: WidgetRegistry }): { get(): Promise<LastRefresh | null>; set(value: LastRefresh): Promise<void> } => {
  let opened: ReturnType<typeof openJsonStore> | undefined;
  const store = async () => (await (opened ??= openJsonStore(options))).store;
  return {
    get: async () => (await store()).lastRefresh.get(),
    set: async (value) => (await store()).lastRefresh.set(value),
  };
};
