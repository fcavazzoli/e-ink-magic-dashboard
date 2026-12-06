import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { CommandDispatcher, CommandHandlers } from '@magicdashboard/core';
import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Command, Dashboard, DashboardId, DomainEvent } from '@magicdashboard/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEventBus, type EventBus, type SubscriberError } from '../bus/event-bus.js';
import { createFakeClock } from '../clock/fake-clock.js';
import { createLogger } from '../logger/logger.js';
import { createDeviceSettingsService, type DeviceSettingsService } from '../settings/device-settings-service.js';
import { STORE_FILES, openJsonStore } from '../store/json-store.js';
import type { DeviceSettingsRepository, Store } from '../store/repositories.js';
import { createCommandHandlers } from './command-handlers.js';
import { createServerDispatcher } from './server-dispatcher.js';

const PSK = 'wifi-psk-7c1e-secret';

let dataDir: string;

beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-commands-'));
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

type Device = {
  store: Store;
  bus: EventBus;
  settings: DeviceSettingsService;
  dispatch: CommandDispatcher;
  /** The `dashboard.activated`, `refresh.requested` and `command.issued` events, in order. */
  events: DomainEvent[];
  subscriberErrors: SubscriberError[];
  logOutput: () => string;
  /** Publishes the events, lets the bus deliver them, and waits for the reactions of the settings service. */
  deliver: (...events: DomainEvent[]) => Promise<void>;
  /** Dispatches the command and lets the bus deliver the events that it published. */
  run: (input: unknown, source?: Parameters<CommandDispatcher>[1]) => ReturnType<CommandDispatcher>;
};

const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * One start of the device as the composition root (card 1.24) wires it: a real store on
 * `dataDir`, a real bus, the real settings service and the real dispatcher. The settings service
 * needs the dispatcher and the handlers need the settings service: a lazy `dispatch` closes the
 * cycle. `extraHandlers` adds handlers that only a test registers.
 */
const start = async (
  extraHandlers: CommandHandlers = {},
  wrapSettingsRepository: (repository: DeviceSettingsRepository) => DeviceSettingsRepository = (repository) => repository,
): Promise<Device> => {
  const { store } = await openJsonStore({ dataDir, widgets });
  const subscriberErrors: SubscriberError[] = [];
  const bus = createEventBus({ onSubscriberError: (report) => subscriberErrors.push(report) });
  const chunks: string[] = [];
  const logger = createLogger({
    clock: createFakeClock({ wall: '2026-12-05T10:00:00.000Z' }),
    level: 'trace',
    destination: { write: (chunk: string) => void chunks.push(chunk) },
  });
  const late: { dispatcher?: CommandDispatcher } = {};
  const dispatch: CommandDispatcher = (input, source) => {
    if (late.dispatcher === undefined) throw new Error('The dispatcher is not ready');
    return late.dispatcher(input, source);
  };
  const settings = createDeviceSettingsService({
    repository: wrapSettingsRepository(store.deviceSettings),
    dashboards: store.dashboards,
    bus,
    dispatch,
    systemTimeZone: () => 'UTC',
  });
  late.dispatcher = createServerDispatcher({ handlers: { ...createCommandHandlers({ settings, bus }), ...extraHandlers }, bus, logger });

  const events: DomainEvent[] = [];
  bus.subscribe('dashboard.activated', (event) => void events.push(event));
  bus.subscribe('refresh.requested', (event) => void events.push(event));
  bus.subscribe('command.issued', (event) => void events.push(event));

  const deliver: Device['deliver'] = async (...published) => {
    for (const event of published) bus.publish(event);
    await tick();
    await settings.settled();
    await tick();
  };
  const run: Device['run'] = async (input, source = 'api') => {
    const result = await dispatch(input, source);
    await tick();
    return result;
  };
  return { store, bus, settings, dispatch, events, subscriberErrors, logOutput: () => chunks.join(''), deliver, run };
};

const createDashboards = async (device: Device, ...names: string[]) => {
  for (const name of names) await device.store.dashboards.put(dashboard(name));
  await device.deliver(...names.map((name) => ({ type: 'dashboard.changed' as const, id: name as DashboardId })));
};

const savedSettings = async () =>
  JSON.parse(await nodeFs.readFile(join(dataDir, STORE_FILES.deviceSettings), 'utf8')) as { activeDashboardId: string | null };

const activated = (device: Device) => device.events.filter((event) => event.type === 'dashboard.activated');

describe('command dispatcher: dashboards', () => {
  it('`dashboard.next` on the last dashboard goes back to the first one, saves it and publishes `dashboard.activated`', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b', 'c');
    expect(await device.run({ type: 'dashboard.activate', id: 'c' })).toEqual({ ok: true });
    device.events.length = 0;

    expect(await device.run({ type: 'dashboard.next' }, 'button')).toEqual({ ok: true });

    expect(device.events).toEqual([
      { type: 'dashboard.activated', id: 'a' },
      { type: 'command.issued', command: { type: 'dashboard.next' }, source: 'button' },
    ]);
    expect((await savedSettings()).activeDashboardId).toBe('a');
  });

  it('`dashboard.next` moves one dashboard for each command, also when two commands arrive together', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b', 'c');
    await device.run({ type: 'dashboard.activate', id: 'a' });
    device.events.length = 0;

    await Promise.all([device.dispatch({ type: 'dashboard.next' }, 'button'), device.dispatch({ type: 'dashboard.next' }, 'button')]);
    await tick();

    expect(activated(device)).toEqual([
      { type: 'dashboard.activated', id: 'b' },
      { type: 'dashboard.activated', id: 'c' },
    ]);
    expect(device.settings.get().activeDashboardId).toBe('c');
  });

  it('`dashboard.next` without an active dashboard activates the first one; `dashboard.prev` from the first one activates the last one', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b', 'c');

    await device.run({ type: 'dashboard.next' });
    expect(device.settings.get().activeDashboardId).toBe('a');
    await device.run({ type: 'dashboard.prev' });
    expect(device.settings.get().activeDashboardId).toBe('c');
    expect(activated(device).map((event) => event.id)).toEqual(['a', 'c']);
  });

  it('`dashboard.next` without dashboards does nothing and gives ok', async () => {
    const device = await start();

    expect(await device.run({ type: 'dashboard.next' })).toEqual({ ok: true });

    expect(activated(device)).toEqual([]);
    expect(device.settings.get().activeDashboardId).toBeNull();
    await expect(nodeFs.access(join(dataDir, STORE_FILES.deviceSettings))).rejects.toThrow();
  });

  it('`dashboard.activate` saves the active dashboard (it stays after a restart) and publishes `dashboard.activated`', async () => {
    const first = await start();
    await createDashboards(first, 'a', 'b');

    expect(await first.run({ type: 'dashboard.activate', id: 'b' })).toEqual({ ok: true });

    expect(activated(first)).toEqual([{ type: 'dashboard.activated', id: 'b' }]);
    first.settings.stop();
    const second = await start();
    expect(second.settings.get().activeDashboardId).toBe('b');
  });

  it('`dashboard.activate` of the active dashboard publishes `dashboard.activated` again', async () => {
    const device = await start();
    await createDashboards(device, 'a');
    await device.run({ type: 'dashboard.activate', id: 'a' });

    expect(await device.run({ type: 'dashboard.activate', id: 'a' })).toEqual({ ok: true });

    expect(activated(device)).toEqual([
      { type: 'dashboard.activated', id: 'a' },
      { type: 'dashboard.activated', id: 'a' },
    ]);
  });

  it('`dashboard.activate` of an unknown dashboard gives `invalid`, saves nothing and publishes nothing', async () => {
    const device = await start();
    await createDashboards(device, 'a');
    await device.run({ type: 'dashboard.activate', id: 'a' });
    device.events.length = 0;

    expect(await device.run({ type: 'dashboard.activate', id: 'gone' })).toMatchObject({ ok: false, code: 'invalid' });

    expect(device.events).toEqual([]);
    expect((await savedSettings()).activeDashboardId).toBe('a');
  });

  it('when the active dashboard is deleted, the next one is saved as the active one and `dashboard.activated` is published (card 1.18)', async () => {
    const device = await start();
    await createDashboards(device, 'a', 'b', 'c');
    await device.run({ type: 'dashboard.activate', id: 'b' });
    device.events.length = 0;

    await device.store.dashboards.delete('b' as DashboardId);
    await device.deliver({ type: 'dashboard.deleted', id: 'b' as DashboardId });

    expect(device.events).toEqual([
      { type: 'dashboard.activated', id: 'c' },
      { type: 'command.issued', command: { type: 'dashboard.activate', id: 'c' }, source: 'system' },
    ]);
    expect(await savedSettings()).toMatchObject({ activeDashboardId: 'c', dashboardOrder: ['a', 'c'] });
    expect(device.subscriberErrors).toEqual([]);
  });
});

/** A settings repository whose writes wait until `release()`. After the release, the writes pass. */
const holdWrites = () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false;
  const wrap = (repository: DeviceSettingsRepository): DeviceSettingsRepository => ({
    get: () => repository.get(),
    set: async (settings) => {
      if (held) await gate;
      await repository.set(settings);
    },
  });
  return {
    wrap,
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      release();
    },
  };
};

describe('command dispatcher: commands that arrive while a settings change waits', () => {
  it('`dashboard.next` sees a delete that waits in the settings queue and activates the dashboard after it', async () => {
    const writes = holdWrites();
    const device = await start({}, writes.wrap);
    await createDashboards(device, 'a', 'b', 'c');
    await device.run({ type: 'dashboard.activate', id: 'a' });
    device.events.length = 0;

    writes.hold();
    // An earlier change holds the queue, so the removal of `b` waits in it.
    const locale = device.settings.setLocale('en-US');
    await device.store.dashboards.delete('b' as DashboardId);
    device.bus.publish({ type: 'dashboard.deleted', id: 'b' as DashboardId });
    await tick();
    const next = device.dispatch({ type: 'dashboard.next' }, 'button');
    writes.release();

    expect(await next).toEqual({ ok: true });
    await locale;
    await device.deliver();
    expect(activated(device)).toEqual([{ type: 'dashboard.activated', id: 'c' }]);
    expect(await savedSettings()).toMatchObject({ activeDashboardId: 'c', dashboardOrder: ['a', 'c'] });
  });

  it('after the delete of the active dashboard, a button command that came first wins over the system activation', async () => {
    const writes = holdWrites();
    const device = await start({}, writes.wrap);
    await createDashboards(device, 'a', 'b', 'c');
    await device.run({ type: 'dashboard.activate', id: 'b' });
    device.events.length = 0;

    writes.hold();
    await device.store.dashboards.delete('b' as DashboardId);
    device.bus.publish({ type: 'dashboard.deleted', id: 'b' as DashboardId });
    await tick();
    const next = device.dispatch({ type: 'dashboard.next' }, 'button');
    writes.release();

    expect(await next).toEqual({ ok: true });
    await device.deliver();
    // No active dashboard when `next` ran: it activated the first one. The system activation of `c` did nothing.
    expect(activated(device)).toEqual([{ type: 'dashboard.activated', id: 'a' }]);
    expect(await savedSettings()).toMatchObject({ activeDashboardId: 'a', dashboardOrder: ['a', 'c'] });
    expect(device.subscriberErrors).toEqual([]);
  });

  it('a settings error that is not an unknown dashboard gives `failed` and goes to the log', async () => {
    const first = await start();
    await createDashboards(first, 'a');
    first.settings.stop();
    // The saved time zone is not valid any more (for example after an ICU update).
    const device = await start({}, (repository) => ({
      get: () => {
        const saved = repository.get();
        return saved === null ? null : { ...saved, timeZone: 'Not/A_Zone' };
      },
      set: (settings) => repository.set(settings),
    }));

    expect(await device.run({ type: 'dashboard.activate', id: 'a' })).toMatchObject({ ok: false, code: 'failed' });

    expect(activated(device)).toEqual([]);
    expect(device.logOutput()).toContain('Invalid device settings');
  });
});

describe('command dispatcher: display and other commands', () => {
  it('`display.refresh` publishes `refresh.requested { force: true }`', async () => {
    const device = await start();

    expect(await device.run({ type: 'display.refresh' })).toEqual({ ok: true });

    expect(device.events).toEqual([
      { type: 'refresh.requested', force: true },
      { type: 'command.issued', command: { type: 'display.refresh' }, source: 'api' },
    ]);
  });

  it.each<unknown>([
    { type: 'device.reboot', confirmed: true },
    { type: 'network.wifi.set', ssid: 'home', psk: PSK, confirmed: true },
    { type: 'connection.delete', id: 'c', confirmed: true },
    { type: 'device.showStatus' },
    { type: 'display.explode' },
  ])('%j gives `unknown`: the server registers no handler for it', async (command) => {
    const device = await start();

    expect(await device.run(command)).toMatchObject({ ok: false, code: 'unknown' });

    expect(device.events).toEqual([]);
  });

  it('a test destructive command with `confirmed: false` gives `unconfirmed` and its handler does not run', async () => {
    const ran: Command[] = [];
    const device = await start({
      // Registered only in this test (AGENTS.md rule 14).
      'device.reboot': async (command) => {
        ran.push(command);
        return { ok: true };
      },
    });

    expect(await device.run({ type: 'device.reboot', confirmed: false }, 'button')).toMatchObject({ ok: false, code: 'unconfirmed' });
    expect(await device.run({ type: 'device.reboot' }, 'button')).toMatchObject({ ok: false, code: 'invalid' });

    expect(ran).toEqual([]);
    expect(device.events).toEqual([]);
  });

  it('`command.issued` and the log never contain the psk', async () => {
    let fail = false;
    const device = await start({
      // Registered only in this test (AGENTS.md rule 14).
      'network.wifi.set': async (command) => {
        if (fail) throw new Error(`nmcli could not connect to ${command.ssid}`);
        return { ok: true };
      },
    });
    const wifi = { type: 'network.wifi.set', ssid: 'home', psk: PSK };

    const results = [await device.run({ ...wifi, confirmed: true }), await device.run({ ...wifi, confirmed: false })];
    fail = true;
    results.push(await device.run({ ...wifi, confirmed: true }));

    expect(results.map((result) => (result.ok ? 'ok' : result.code))).toEqual(['ok', 'unconfirmed', 'failed']);
    expect(device.events).toEqual([{ type: 'command.issued', command: { type: 'network.wifi.set', ssid: 'home', confirmed: true }, source: 'api' }]);
    expect(device.logOutput()).toContain('command handler failed');
    expect(JSON.stringify({ events: device.events, results })).not.toContain(PSK);
    expect(device.logOutput()).not.toContain(PSK);
  });
});
