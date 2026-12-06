import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Command, CommandSource, Dashboard, DashboardId } from '@magicdashboard/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEventBus, type EventBus, type SubscriberError } from '../bus/event-bus.js';
import { STORE_FILES, openJsonStore } from '../store/json-store.js';
import type { Store } from '../store/repositories.js';
import { createDeviceSettingsService, readSystemTimeZone, type Dispatch, type DeviceSettingsService } from './device-settings-service.js';

let dataDir: string;

beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-settings-'));
});

afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const widgets: WidgetRegistry = { get: () => undefined, list: () => [] };

const dashboard = (id: string): Dashboard => ({
  schemaVersion: 1,
  id: id as DashboardId,
  name: `Dashboard ${id}`,
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [],
  updatedAt: '2026-12-05T10:00:00.000Z',
});

const ids = (...values: string[]) => values as DashboardId[];

type Dispatched = { command: Command; source: CommandSource };

type Device = {
  store: Store;
  bus: EventBus;
  service: DeviceSettingsService;
  dispatched: Dispatched[];
  subscriberErrors: SubscriberError[];
  /** Publishes the events, lets the bus deliver them, and waits for the reactions of the service. */
  deliver: (...events: Parameters<EventBus['publish']>[0][]) => Promise<void>;
};

/**
 * What the fake dispatcher does with a command after it records it. `record` only records it;
 * `activate` saves the active dashboard as the handler of card 1.23 does.
 */
type Handler = 'record' | 'activate' | ((command: Command) => ReturnType<Dispatch>);

/** One start of the device: a store on `dataDir`, a real bus, a fake `dispatch`. */
const start = async (systemTimeZone = 'America/Argentina/Buenos_Aires', handler: Handler = 'record'): Promise<Device> => {
  const { store } = await openJsonStore({ dataDir, widgets });
  const subscriberErrors: SubscriberError[] = [];
  const bus = createEventBus({ onSubscriberError: (report) => subscriberErrors.push(report) });
  const dispatched: Dispatched[] = [];
  const service: DeviceSettingsService = createDeviceSettingsService({
    repository: store.deviceSettings,
    dashboards: store.dashboards,
    bus,
    dispatch: async (command, source) => {
      dispatched.push({ command, source });
      if (typeof handler === 'function') return handler(command);
      if (handler === 'activate' && command.type === 'dashboard.activate') await service.setActiveDashboard(command.id);
      return { ok: true };
    },
    systemTimeZone: () => systemTimeZone,
  });
  const deliver: Device['deliver'] = async (...events) => {
    for (const event of events) bus.publish(event);
    // The bus delivers on the next tick (not a sleep: no time passes).
    await new Promise((resolve) => setImmediate(resolve));
    await service.settled();
  };
  return { store, bus, service, dispatched, subscriberErrors, deliver };
};

/** Saves the dashboards and publishes `dashboard.changed` for each one, as the API does. */
const createDashboards = async (device: Device, ...names: string[]) => {
  for (const name of names) await device.store.dashboards.put(dashboard(name));
  await device.deliver(...names.map((name) => ({ type: 'dashboard.changed' as const, id: name as DashboardId })));
};

const deleteDashboard = async (device: Device, name: string) => {
  await device.store.dashboards.delete(name as DashboardId);
  await device.deliver({ type: 'dashboard.deleted', id: name as DashboardId });
};

describe('device settings: defaults', () => {
  it('before the first save: no active dashboard, an empty order, es-AR and the system time zone', async () => {
    const device = await start('Europe/Madrid');

    expect(device.service.get()).toEqual({ activeDashboardId: null, dashboardOrder: [], locale: 'es-AR', timeZone: 'Europe/Madrid' });
  });

  it('readSystemTimeZone gives a time zone that the store accepts', () => {
    const zone = readSystemTimeZone();
    expect(() => new Intl.DateTimeFormat('en', { timeZone: zone })).not.toThrow();
  });
});

describe('device settings: values stay after a restart', () => {
  it('a new store on the same dataDir gives the saved active dashboard, order, locale and time zone', async () => {
    const first = await start('America/Argentina/Buenos_Aires');
    await createDashboards(first, 'a', 'b', 'c');
    await first.service.setDashboardOrder(ids('c', 'a', 'b'));
    await first.service.setActiveDashboard('a' as DashboardId);
    await first.service.setLocale('en-US');
    await first.service.setTimeZone('Asia/Tokyo');
    first.service.stop();

    // A different system time zone at the second start: the saved value wins.
    const second = await start('Europe/Madrid');

    expect(second.service.get()).toEqual({ activeDashboardId: 'a', dashboardOrder: ['c', 'a', 'b'], locale: 'en-US', timeZone: 'Asia/Tokyo' });
  });

  it('a dashboard saved before a crash, but missing from the order, goes to the end of the order at the next start', async () => {
    const first = await start();
    await createDashboards(first, 'a', 'b');
    await first.service.setActiveDashboard('b' as DashboardId);
    // A crash after the save of the dashboard, before the event: the settings did not change.
    await first.store.dashboards.put(dashboard('c'));
    // A crash after the delete of the active dashboard, before the event.
    await first.store.dashboards.delete('b' as DashboardId);
    first.service.stop();

    const second = await start();

    expect(second.service.get()).toMatchObject({ activeDashboardId: null, dashboardOrder: ['a', 'c'] });
  });
});

describe('device settings: order of the dashboards', () => {
  it('a saved order with a duplicate id is repaired at start-up, and a new order is accepted', async () => {
    const first = await start();
    await createDashboards(first, 'a', 'b');
    await first.store.deviceSettings.set({ ...first.service.get(), dashboardOrder: ids('a', 'a', 'b') });
    first.service.stop();

    const second = await start();

    expect(second.service.get().dashboardOrder).toEqual(['a', 'b']);
    await second.service.setDashboardOrder(ids('b', 'a'));
    expect((await start()).service.get().dashboardOrder).toEqual(['b', 'a']);
  });

  it('a new dashboard goes to the end of the order', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b');
    await device.service.setDashboardOrder(ids('b', 'a'));

    await createDashboards(device, 'c');

    expect(device.service.get().dashboardOrder).toEqual(['b', 'a', 'c']);
  });

  it('two dashboards created in the same tick are both in the order, in the order of the events', async () => {
    const device = await start();
    await device.store.dashboards.put(dashboard('a'));
    await device.store.dashboards.put(dashboard('b'));

    await device.deliver({ type: 'dashboard.changed', id: 'a' as DashboardId }, { type: 'dashboard.changed', id: 'b' as DashboardId });

    expect(device.service.get().dashboardOrder).toEqual(['a', 'b']);
    expect((await start()).service.get().dashboardOrder).toEqual(['a', 'b']);
  });

  it('a change of a dashboard that is already in the order does not move it and does not write the file', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b');
    const before = await nodeFs.stat(join(dataDir, STORE_FILES.deviceSettings));

    await device.deliver({ type: 'dashboard.changed', id: 'a' as DashboardId });

    expect(device.service.get().dashboardOrder).toEqual(['a', 'b']);
    const after = await nodeFs.stat(join(dataDir, STORE_FILES.deviceSettings));
    expect(after.ino).toBe(before.ino); // the atomic write replaces the file (a new inode)
  });

  it('an order that does not have each dashboard exactly one time is rejected and nothing changes', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b');

    await expect(device.service.setDashboardOrder(ids('a'))).rejects.toThrow(RangeError);
    await expect(device.service.setDashboardOrder(ids('a', 'a'))).rejects.toThrow(RangeError);
    await expect(device.service.setDashboardOrder(ids('a', 'x'))).rejects.toThrow(RangeError);

    expect(device.service.get().dashboardOrder).toEqual(['a', 'b']);
  });

  it('a deleted dashboard that is not active leaves the order and nothing is emitted', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b', 'c');
    await device.service.setActiveDashboard('a' as DashboardId);

    await deleteDashboard(device, 'b');

    expect(device.service.get()).toMatchObject({ activeDashboardId: 'a', dashboardOrder: ['a', 'c'] });
    expect(device.dispatched).toEqual([]);
  });
});

describe('device settings: delete of the active dashboard', () => {
  it('emits dashboard.activate with the next dashboard in the order, as a system command, and does not save it itself', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b', 'c');
    await device.service.setDashboardOrder(ids('c', 'a', 'b'));
    await device.service.setActiveDashboard('a' as DashboardId);

    await deleteDashboard(device, 'a');

    expect(device.dispatched).toEqual([{ command: { type: 'dashboard.activate', id: 'b' }, source: 'system' }]);
    // The fake dispatcher does not run the command: only its handler saves the new active dashboard.
    expect(device.service.get()).toMatchObject({ activeDashboardId: null, dashboardOrder: ['c', 'b'] });
    expect((await start()).service.get()).toMatchObject({ activeDashboardId: null, dashboardOrder: ['c', 'b'] });
  });

  it('with the handler of the command, the next dashboard becomes active and stays after a restart', async () => {
    const device = await start(undefined, 'activate');
    await createDashboards(device, 'a', 'b', 'c');
    await device.service.setActiveDashboard('a' as DashboardId);

    await deleteDashboard(device, 'a');

    expect(device.service.get()).toMatchObject({ activeDashboardId: 'b', dashboardOrder: ['b', 'c'] });
    expect((await start()).service.get()).toMatchObject({ activeDashboardId: 'b', dashboardOrder: ['b', 'c'] });
  });

  it('two deletes in one drain: the second one sees the dashboard that the first one activated', async () => {
    const device = await start(undefined, 'activate');
    await createDashboards(device, 'a', 'b', 'c');
    await device.service.setActiveDashboard('a' as DashboardId);
    await device.store.dashboards.delete('a' as DashboardId);
    await device.store.dashboards.delete('b' as DashboardId);

    await device.deliver({ type: 'dashboard.deleted', id: 'a' as DashboardId }, { type: 'dashboard.deleted', id: 'b' as DashboardId });

    expect(device.dispatched.map((item) => item.command)).toEqual([
      { type: 'dashboard.activate', id: 'b' },
      { type: 'dashboard.activate', id: 'c' },
    ]);
    expect(device.service.get()).toMatchObject({ activeDashboardId: 'c', dashboardOrder: ['c'] });
    expect(device.subscriberErrors).toEqual([]);
  });

  it('a dispatch that returns ok: false is reported through the bus, and the deleted dashboard is not active', async () => {
    const device = await start(undefined, async () => ({ ok: false, code: 'failed', message: 'handler failed' }));
    await createDashboards(device, 'a', 'b');
    await device.service.setActiveDashboard('a' as DashboardId);

    await deleteDashboard(device, 'a');

    expect(device.subscriberErrors.map((report) => report.eventType)).toEqual(['dashboard.deleted']);
    expect(String(device.subscriberErrors[0]?.error)).toContain('failed');
    expect(device.service.get()).toMatchObject({ activeDashboardId: null, dashboardOrder: ['b'] });
  });

  it('after the last dashboard of the order, the next one is the first one', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b', 'c');
    await device.service.setActiveDashboard('c' as DashboardId);

    await deleteDashboard(device, 'c');

    expect(device.dispatched.map((item) => item.command)).toEqual([{ type: 'dashboard.activate', id: 'a' }]);
  });

  it('if no dashboard remains, the active dashboard becomes null (also after a restart) and nothing is emitted', async () => {
    const device = await start();
    await createDashboards(device, 'a');
    await device.service.setActiveDashboard('a' as DashboardId);

    await deleteDashboard(device, 'a');

    expect(device.dispatched).toEqual([]);
    expect(device.service.get()).toMatchObject({ activeDashboardId: null, dashboardOrder: [] });
    expect((await start()).service.get()).toMatchObject({ activeDashboardId: null, dashboardOrder: [] });
  });
});

describe('device settings: validation', () => {
  it('rejects an unknown active dashboard, a locale or a time zone that Intl does not accept, and the file stays readable', async () => {
    const device = await start();
    await createDashboards(device, 'a');

    await expect(device.service.setActiveDashboard('x' as DashboardId)).rejects.toThrow(RangeError);
    await expect(device.service.setLocale('not a locale!')).rejects.toThrow(RangeError);
    await expect(device.service.setTimeZone('Mars/Olympus_Mons')).rejects.toThrow(RangeError);

    expect(device.service.get()).toMatchObject({ activeDashboardId: null, locale: 'es-AR', timeZone: 'America/Argentina/Buenos_Aires' });
    await expect(start()).resolves.toBeDefined();
  });

  it('a failed write is reported through the bus and the next change still runs', async () => {
    const device = await start();
    await createDashboards(device, 'a');
    // A folder in place of the file: the rename of the atomic write fails.
    await nodeFs.rm(join(dataDir, STORE_FILES.deviceSettings));
    await nodeFs.mkdir(join(dataDir, STORE_FILES.deviceSettings));
    await device.store.dashboards.put(dashboard('b'));

    await device.deliver({ type: 'dashboard.changed', id: 'b' as DashboardId });

    expect(device.subscriberErrors.map((report) => report.eventType)).toEqual(['dashboard.changed']);
    // The memory agrees with the saved dashboards; the file does not have the change yet.
    expect(device.service.get().dashboardOrder).toEqual(['a', 'b']);

    await nodeFs.rm(join(dataDir, STORE_FILES.deviceSettings), { recursive: true });
    await device.service.setLocale('es-AR'); // the same value: the pending change is written
    expect((await start()).service.get().dashboardOrder).toEqual(['a', 'b']);
  });

  it('after a failed write of a delete, the deleted dashboard is not in the order and a new order is accepted', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b', 'c');
    await nodeFs.rm(join(dataDir, STORE_FILES.deviceSettings));
    await nodeFs.mkdir(join(dataDir, STORE_FILES.deviceSettings));

    await deleteDashboard(device, 'b');

    expect(device.subscriberErrors.map((report) => report.eventType)).toEqual(['dashboard.deleted']);
    expect(device.service.get().dashboardOrder).toEqual(['a', 'c']);
    await nodeFs.rm(join(dataDir, STORE_FILES.deviceSettings), { recursive: true });
    await device.service.setDashboardOrder(ids('c', 'a'));
    expect((await start()).service.get().dashboardOrder).toEqual(['c', 'a']);
  });

  it('a value that is already saved does not write the file', async () => {
    const device = await start();
    await createDashboards(device, 'a');
    await device.service.setActiveDashboard('a' as DashboardId);
    const before = await nodeFs.stat(join(dataDir, STORE_FILES.deviceSettings));

    await device.service.setActiveDashboard('a' as DashboardId);
    await device.service.setLocale('es-AR');
    await device.service.setTimeZone('America/Argentina/Buenos_Aires');

    const after = await nodeFs.stat(join(dataDir, STORE_FILES.deviceSettings));
    expect(after.ino).toBe(before.ino);
  });
});
