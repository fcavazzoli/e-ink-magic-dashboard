import type { Timers } from '@magicdashboard/sdk/provider';
import type { Dashboard, DashboardId } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';

import type { EventBus, Unsubscribe } from '../bus/event-bus.js';
import { SYSTEM_PROVIDER_ID } from '../providers/system-provider.js';

/** The id of the temporary system dashboard. A dashboard of the store has a UUID, so the ids never collide. */
export const STATUS_DASHBOARD_ID = 'system:status' as DashboardId;

/** The status screen goes back to the previous dashboard after this time, if no refresh request comes first [PROPOSED, ADR-0018]. */
export const STATUS_SCREEN_MS = 10 * 60_000;

/**
 * The temporary system dashboard: one `device-status` widget on all the canvas, bound to the
 * system provider. It is only in memory: never in the store, never in `GET /api/dashboards`.
 */
export const statusDashboard: Dashboard = {
  schemaVersion: 1,
  id: STATUS_DASHBOARD_ID,
  name: 'Device status',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [
    {
      instanceId: 'system:status:device' as Dashboard['widgets'][number]['instanceId'],
      widgetType: 'device-status',
      // The version of the widget in the code: a new version of `device-status` never draws "not available" here.
      widgetVersion: registry.get('device-status')?.version ?? 1,
      layout: { x: 0, y: 0, w: 800, h: 480, zIndex: 0 },
      config: {},
      bindings: { device: { providerId: SYSTEM_PROVIDER_ID, query: {} } },
    },
  ],
  updatedAt: '1970-01-01T00:00:00.000Z',
};

export type StatusScreenOptions = {
  bus: EventBus;
  /** The timer port, on the monotonic time of the clock (AGENTS.md rule 13). */
  timers: Timers;
  /** The active dashboard of the device settings: the dashboard to go back to. */
  activeDashboardId: () => DashboardId | null;
  /** Default: `STATUS_SCREEN_MS`. */
  showForMs?: number;
};

export type StatusScreen = {
  /**
   * Shows the status dashboard: publishes `dashboard.activated` with its id and starts the
   * 10 min timer. The device settings do not change. A second call while it shows starts the
   * timer again. The handler of `device.showStatus` calls it.
   */
  show(): void;
  /** The id of the status dashboard while it shows, else `null`. */
  activeId(): DashboardId | null;
  /** The status dashboard while it shows (for the scheduler), else nothing. */
  list(): readonly Dashboard[];
  /** The status dashboard for its id (also after it stops to show: a render that started still finds it). */
  get(id: DashboardId): Dashboard | undefined;
  /** Listens to `refresh.requested` and `dashboard.activated`. */
  start(): void;
  /** Stops to listen and cancels the timer. The device stays on the dashboard that it shows. */
  stop(): void;
};

/**
 * The temporary system dashboard of `device.showStatus` (card 1.26) [PROPOSED, ADR-0018]. The
 * coordinator and the scheduler read the dashboards through it (the composition root wraps their
 * readers), so the status dashboard becomes the active one only for them. It goes back to the
 * previous dashboard (the active dashboard of the settings, which did not change) at the first
 * of these two:
 * - the next `refresh.requested` (the `display.refresh` command): the coalescing window of the
 *   coordinator joins the request and the return, so the refresh draws the previous dashboard;
 * - the end of the 10 min timer.
 * It goes back with an event (AGENTS.md rule 7): `dashboard.activated` with the previous id, or
 * `dashboard.deleted` with the status id when no dashboard is active (the coordinator then has no
 * active dashboard). Another `dashboard.activated` (for example `dashboard.next`) ends the
 * status screen with no event: that dashboard is the active one. An event that the bus delivers
 * after `show()` but that was published before it does not end the status screen. A `snapshot.updated` is not a
 * refresh request here: the data of the status dashboard itself would end it at once.
 */
export function createStatusScreen(options: StatusScreenOptions): StatusScreen {
  const { bus, timers } = options;
  const showForMs = options.showForMs ?? STATUS_SCREEN_MS;
  let showing = false;
  /**
   * The `dashboard.activated` events of the status dashboard that this module published and the
   * bus did not deliver yet. The bus is FIFO: an event that comes while this number is not 0 was
   * published before the status screen started (for example by a `dashboard.next` just before),
   * so it does not end the status screen.
   */
  let undelivered = 0;
  let cancelTimer: (() => void) | null = null;
  let unsubscribes: Unsubscribe[] = [];

  const clear = () => {
    showing = false;
    cancelTimer?.();
    cancelTimer = null;
  };

  const goBack = () => {
    if (!showing) return;
    clear();
    const previous = options.activeDashboardId();
    bus.publish(previous === null ? { type: 'dashboard.deleted', id: STATUS_DASHBOARD_ID } : { type: 'dashboard.activated', id: previous });
  };

  return {
    show() {
      clear();
      showing = true;
      cancelTimer = timers.after(showForMs, () => {
        cancelTimer = null;
        goBack();
      });
      // Only the subscriber of `start()` counts the event down: with no subscriber, do not count it.
      if (unsubscribes.length > 0) undelivered += 1;
      bus.publish({ type: 'dashboard.activated', id: STATUS_DASHBOARD_ID });
    },
    activeId: () => (showing ? STATUS_DASHBOARD_ID : null),
    list: () => (showing ? [statusDashboard] : []),
    get: (id) => (id === STATUS_DASHBOARD_ID ? statusDashboard : undefined),
    start() {
      if (unsubscribes.length > 0) return;
      unsubscribes = [
        bus.subscribe('refresh.requested', () => {
          if (undelivered === 0) goBack();
        }),
        bus.subscribe('dashboard.activated', (event) => {
          if (event.id === STATUS_DASHBOARD_ID) undelivered = Math.max(0, undelivered - 1);
          else if (undelivered === 0) clear();
        }),
      ];
    },
    stop() {
      for (const unsubscribe of unsubscribes) unsubscribe();
      unsubscribes = [];
      undelivered = 0;
      clear();
    },
  };
}
