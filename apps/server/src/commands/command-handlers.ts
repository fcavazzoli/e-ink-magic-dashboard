import type { CommandHandlers, HandlerResult } from '@magicdashboard/core';
import type { DashboardId } from '@magicdashboard/types';

import type { EventBus } from '../bus/event-bus.js';
import { UnknownDashboardError, type DeviceSettingsService } from '../settings/device-settings-service.js';
import type { StatusScreen } from '../system/status-screen.js';

export type CommandHandlersOptions = {
  settings: Pick<DeviceSettingsService, 'setActiveDashboard' | 'setActiveDashboardIfNone' | 'stepActiveDashboard'>;
  bus: Pick<EventBus, 'publish'>;
  /** The temporary status dashboard (card 1.26). Without it, `device.showStatus` has no handler (`unknown`). */
  statusScreen?: Pick<StatusScreen, 'show'>;
};

/**
 * The handlers of the Phase 1 commands (card 1.23), one for each command (AGENTS.md rule 8):
 * - `dashboard.activate` saves the active dashboard and then publishes `dashboard.activated`,
 *   also when the id is already the active one (the settings service does not write the file
 *   again). An id that is not in the order gives `invalid` and publishes nothing.
 * - `dashboard.activate` from the system (the reaction to the delete of the active dashboard)
 *   saves the id only if no dashboard is active when it runs. If a newer command activated a
 *   dashboard first, it does nothing and gives `ok` [PROPOSED, ADR-0018].
 * - `dashboard.next` / `dashboard.prev` activate the dashboard after / before the active one in
 *   the order, with a wrap-around. The settings service picks the dashboard and saves it in one
 *   change, so the pick sees the changes that wait in its queue. With no active dashboard, `next`
 *   activates the first one and `prev` the last one [PROPOSED, ADR-0018]. Without dashboards,
 *   they do nothing and give `ok`.
 * - `display.refresh` publishes `refresh.requested { force: true }`; the coordinator listens to it.
 * - `device.showStatus` shows the temporary status dashboard (card 1.26): the status screen
 *   publishes `dashboard.activated` with its id and goes back to the previous dashboard at the
 *   next refresh request or after 10 min [PROPOSED, ADR-0018]. It does not change the settings
 *   and does not dispatch a command.
 * No handler for the destructive commands (AGENTS.md rule 14, until ADR-0006 is accepted): the
 * dispatcher gives `unknown` for them.
 * A handler must not call `settings.settled()`: the settings service waits for `dispatch` inside
 * a reaction, so that call would never resolve.
 */
export function createCommandHandlers(options: CommandHandlersOptions): CommandHandlers {
  const { settings, bus, statusScreen } = options;

  /** Runs `save`. An unknown dashboard gives `invalid`; all other errors go to the dispatcher (`failed`). */
  const saving = async (id: DashboardId, save: () => Promise<boolean>): Promise<HandlerResult> => {
    try {
      if (!(await save())) return { ok: true };
    } catch (error) {
      if (error instanceof UnknownDashboardError) return { ok: false, code: 'invalid', message: `Unknown dashboard: ${id}` };
      throw error;
    }
    bus.publish({ type: 'dashboard.activated', id });
    return { ok: true };
  };

  const step = async (offset: 1 | -1): Promise<HandlerResult> => {
    const target = await settings.stepActiveDashboard(offset);
    if (target !== null) bus.publish({ type: 'dashboard.activated', id: target });
    return { ok: true };
  };

  return {
    'dashboard.activate': (command, source) =>
      source === 'system'
        ? saving(command.id, () => settings.setActiveDashboardIfNone(command.id))
        : saving(command.id, async () => {
            await settings.setActiveDashboard(command.id);
            return true;
          }),
    'dashboard.next': () => step(1),
    'dashboard.prev': () => step(-1),
    'display.refresh': async () => {
      bus.publish({ type: 'refresh.requested', force: true });
      return { ok: true };
    },
    ...(statusScreen === undefined
      ? {}
      : {
          'device.showStatus': async () => {
            statusScreen.show();
            return { ok: true };
          },
        }),
  };
}
