import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { registry } from '@magicdashboard/widgets';

import { STORE_FILES, openJsonStore } from '../store/json-store.js';
import { storeLastRefresh } from './store-last-refresh.js';

let dataDir: string;
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'panel-check-store-'));
});
afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

describe('the last refresh of the panel check', () => {
  it('on an empty data folder, the server can start after the check and sees its refresh', async () => {
    const lastRefresh = storeLastRefresh({ dataDir, widgets: registry });
    expect(await lastRefresh.get()).toBeNull();
    await lastRefresh.set({ bootId: 'boot-a', endMono: 42_000 });

    const { store } = await openJsonStore({ dataDir, widgets: registry });
    expect(store.lastRefresh.get()).toEqual({ bootId: 'boot-a', endMono: 42_000 });
  });

  it('opens nothing before the first get or set (the SPI lock comes first)', async () => {
    storeLastRefresh({ dataDir, widgets: registry });
    expect(await nodeFs.readdir(dataDir)).toEqual([]);
  });

  it('a store that the server refuses is refused too (store files without meta.json)', async () => {
    await nodeFs.writeFile(join(dataDir, STORE_FILES.lastRefresh), JSON.stringify({ bootId: 'boot-a', endMono: 1 }));
    await expect(storeLastRefresh({ dataDir, widgets: registry }).get()).rejects.toThrow(/meta\.json/);
  });
});
