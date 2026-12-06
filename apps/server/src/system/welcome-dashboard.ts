import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { Clock, Dashboard, DashboardId, WidgetInstance } from '@magicdashboard/types';

import type { EventBus, Unsubscribe } from '../bus/event-bus.js';
import { publishDelivered } from '../bus/publish-delivered.js';
import type { Logger } from '../logger/logger.js';
import { SYSTEM_PROVIDER_ID } from '../providers/system-provider.js';
import type { Dispatch, DeviceSettingsService } from '../settings/device-settings-service.js';
import type { DashboardRepository } from '../store/repositories.js';

/**
 * The fixed id of the welcome dashboard [PROPOSED, ADR-0018]. The API gives a UUID to each
 * dashboard that it makes, so the ids never collide. A fixed id makes the creation idempotent: two
 * creations (two deletes that both see an empty store) replace the same dashboard.
 */
export const WELCOME_DASHBOARD_ID = 'welcome' as DashboardId;

/** The instance id of the `welcome` widget in the welcome dashboard. */
export const WELCOME_INSTANCE_ID = 'welcome-device' as WidgetInstance['instanceId'];

/**
 * The welcome dashboard (card 1.27, architecture §6 "First boot"): one `welcome` widget on all the
 * canvas, bound to the system provider (`device.info`). It is a normal dashboard of the store: the
 * editor shows it, and the user can change or delete it.
 */
export const welcomeDashboard = (options: { registry: WidgetRegistry; updatedAt: string }): Dashboard => ({
  schemaVersion: 1,
  id: WELCOME_DASHBOARD_ID,
  name: 'Welcome',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [
    {
      instanceId: WELCOME_INSTANCE_ID,
      widgetType: 'welcome',
      // The version of the widget in the code at creation: a later migration of `welcome` changes it.
      widgetVersion: options.registry.get('welcome')?.version ?? 1,
      layout: { x: 0, y: 0, w: 800, h: 480, zIndex: 0 },
      config: {},
      bindings: { device: { providerId: SYSTEM_PROVIDER_ID, query: {} } },
    },
  ],
  updatedAt: options.updatedAt,
});

export type WelcomeDashboardOptions = {
  dashboards: Pick<DashboardRepository, 'list' | 'put'>;
  registry: WidgetRegistry;
  clock: Pick<Clock, 'wallNow'>;
};

/**
 * Saves the welcome dashboard if the store has no dashboard, and gives `true` when it saved it.
 * The composition root calls it at start-up, after the seed and before the settings service reads
 * the dashboards: the service puts it in the order, and `start()` activates the first dashboard of
 * the order through `dashboard.activate` (AGENTS.md rule 8).
 */
export const putWelcomeDashboardIfEmpty = async (options: WelcomeDashboardOptions): Promise<boolean> => {
  if (options.dashboards.list().length > 0) return false;
  await options.dashboards.put(welcomeDashboard({ registry: options.registry, updatedAt: options.clock.wallNow().toISOString() }));
  return true;
};

export type WelcomeKeeperOptions = WelcomeDashboardOptions & {
  bus: EventBus;
  settings: Pick<DeviceSettingsService, 'get' | 'settled'>;
  dispatch: Dispatch;
  logger: Logger;
};

export type WelcomeKeeper = {
  /** Resolves when the reactions to the events delivered until now are complete. */
  settled(): Promise<void>;
  /** Stops the reactions to the bus events. */
  stop: Unsubscribe;
};

/**
 * Keeps one dashboard in the store while the server runs (card 1.27) [PROPOSED, ADR-0018]. At each
 * `dashboard.deleted`, if the store has no dashboard, it does these steps as one reaction:
 * 1. It saves the welcome dashboard and publishes `dashboard.changed`, and waits for the delivery,
 *    so the settings service puts the dashboard in the order.
 * 2. It waits for the settings service. If the welcome dashboard is in the order and no dashboard
 *    is active, it emits `dashboard.activate` with the welcome dashboard from the system (AGENTS.md
 *    rule 8). The handler saves it only if no dashboard is active when it runs.
 * It reads the store, not the id of the event: the status screen also publishes `dashboard.deleted`.
 * Only a welcome dashboard that the keeper made gets activated: a `dashboard.changed` of the
 * welcome dashboard from the API (an edit) activates nothing.
 * The delete of the welcome dashboard when it is the last one makes it again, one time: the
 * creation is a `dashboard.changed`, never a delete, so there is no loop. The delete of the welcome
 * dashboard when other dashboards remain keeps it deleted.
 * If the save fails, the keeper does not try again: the error goes to the bus error report, and the
 * start-up makes the dashboard after a restart [PROPOSED, ADR-0018].
 * The composition root must make it after the settings service: the reaction of the service to
 * `dashboard.deleted` and `dashboard.changed` must start first, so `settled()` of the service
 * waits for it.
 */
export function createWelcomeKeeper(options: WelcomeKeeperOptions): WelcomeKeeper {
  const { bus, settings, dispatch, logger } = options;
  let chain: Promise<void> = Promise.resolve();
  const reactions = new Set<Promise<void>>();

  /** Runs `work` after the earlier reactions, and tracks it for `settled()`. */
  const react = (work: () => Promise<void>): Promise<void> => {
    const run = chain.then(work);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    reactions.add(run);
    const done = () => {
      reactions.delete(run);
    };
    run.then(done, done);
    return run;
  };

  const onDeleted = async (): Promise<void> => {
    if (!(await putWelcomeDashboardIfEmpty(options))) return;
    logger.info({ dashboardId: WELCOME_DASHBOARD_ID }, 'no dashboard remains: the welcome dashboard was made');
    // Not through `react`: the delivery does not wait for the chain, so no deadlock.
    await publishDelivered(bus, { type: 'dashboard.changed', id: WELCOME_DASHBOARD_ID });
    await settings.settled();
    const current = settings.get();
    // The user can delete the welcome dashboard, or activate a dashboard, in the meantime.
    if (current.activeDashboardId !== null || !current.dashboardOrder.includes(WELCOME_DASHBOARD_ID)) return;
    const result = await dispatch({ type: 'dashboard.activate', id: WELCOME_DASHBOARD_ID }, 'system');
    if (!result.ok) throw new Error(`dashboard.activate ${WELCOME_DASHBOARD_ID} failed: ${result.code}: ${result.message}`);
  };

  const unsubscribe = bus.subscribe('dashboard.deleted', () => react(onDeleted));

  return {
    settled: async () => {
      while (reactions.size > 0) await Promise.allSettled([...reactions]);
    },
    stop: unsubscribe,
  };
}
