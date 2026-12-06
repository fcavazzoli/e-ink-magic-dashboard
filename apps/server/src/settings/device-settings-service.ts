import type { Command, CommandSource, DashboardId } from '@magicdashboard/types';

import type { EventBus, Unsubscribe } from '../bus/event-bus.js';
import { deviceSettingsFileSchema } from '../store/file-schemas.js';
import type { DashboardRepository, DeviceSettings, DeviceSettingsRepository } from '../store/repositories.js';

/** The default `locale` when no settings were ever saved [PROPOSED, ADR-0018]. */
export const DEFAULT_LOCALE = 'es-AR';

/**
 * The part of the result of the command dispatcher (card 1.23) that the service reads. The
 * dispatcher reports a failure with `ok: false`, not with a rejection.
 */
export type DispatchResult = { ok: true } | { ok: false; code: string; message: string };

/**
 * The port to the command dispatcher (card 1.23). The service emits commands through it and
 * never runs their action itself (AGENTS.md rule 8). A result with `ok: false` is reported as an
 * error of the bus subscriber.
 */
export type Dispatch = (command: Command, source: CommandSource) => Promise<DispatchResult>;

export type DeviceSettingsServiceOptions = {
  repository: DeviceSettingsRepository;
  /** Read one time at start-up, to make the order agree with the saved dashboards. */
  dashboards: Pick<DashboardRepository, 'list'>;
  bus: EventBus;
  dispatch: Dispatch;
  /**
   * The IANA time zone of the system, the default `timeZone` [PROPOSED, ADR-0018]. Read one
   * time at start-up. The composition root gives `readSystemTimeZone`; tests give a fixed value.
   */
  systemTimeZone: () => string;
};

/** The error for a dashboard id that is not in the order. It is a `RangeError`. */
export class UnknownDashboardError extends RangeError {
  constructor(id: DashboardId) {
    super(`Unknown dashboard: ${id}`);
    this.name = 'UnknownDashboardError';
  }
}

export type DeviceSettingsService = {
  get(): DeviceSettings;
  /** The handler of `dashboard.activate` (card 1.23) calls it. Rejects with an `UnknownDashboardError` for an id that is not in the order. */
  setActiveDashboard(id: DashboardId | null): Promise<void>;
  /**
   * The handler of a `dashboard.activate` from the system (card 1.23) calls it. Saves `id` only
   * if no dashboard is active when the change runs, and gives `true` when it saved it. Rejects with
   * an `UnknownDashboardError` if it would save an id that is not in the order [PROPOSED, ADR-0018].
   */
  setActiveDashboardIfNone(id: DashboardId): Promise<boolean>;
  /**
   * The handler of `dashboard.next` (`1`) and `dashboard.prev` (`-1`) calls it (card 1.23). Picks
   * the dashboard after / before the active one, with a wrap-around, and saves it in the same
   * change, so it sees all the earlier changes. With no active dashboard, `1` picks the first one
   * and `-1` the last one [PROPOSED, ADR-0018]. Gives the saved id, or `null` (and saves nothing)
   * when there are no dashboards.
   */
  stepActiveDashboard(offset: 1 | -1): Promise<DashboardId | null>;
  /** Rejects with a `RangeError` if `order` does not have the same dashboards as the current order. */
  setDashboardOrder(order: readonly DashboardId[]): Promise<void>;
  /** Rejects with a `RangeError` if `Intl` does not accept the BCP 47 tag. */
  setLocale(locale: string): Promise<void>;
  /** Rejects with a `RangeError` if `Intl` does not accept the IANA time zone. */
  setTimeZone(timeZone: string): Promise<void>;
  /** Resolves when the changes and the reactions to the events delivered until now are complete. */
  settled(): Promise<void>;
  /** Stops the reactions to the bus events. */
  stop: Unsubscribe;
};

/** The time zone of the Node process, or `UTC` if `Intl` does not give a valid one. */
export const readSystemTimeZone = (): string => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return deviceSettingsFileSchema.shape.timeZone.safeParse(zone).success ? zone : 'UTC';
};

const sameMembers = (a: readonly DashboardId[], b: readonly DashboardId[]): boolean =>
  a.length === b.length && new Set(a).size === a.length && b.every((id) => a.includes(id));

const sameSettings = (a: DeviceSettings, b: DeviceSettings): boolean =>
  a.activeDashboardId === b.activeDashboardId &&
  a.locale === b.locale &&
  a.timeZone === b.timeZone &&
  a.dashboardOrder.length === b.dashboardOrder.length &&
  a.dashboardOrder.every((id, index) => b.dashboardOrder[index] === id);

/** Throws the one error, or an `AggregateError` with all of them. */
const throwErrors = (errors: readonly unknown[]): void => {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, 'The reaction to dashboard.deleted failed');
};

/**
 * The device settings of card 1.18: the active dashboard, the order of the dashboards (for
 * `dashboard.next`/`prev`), `locale` and `timeZone`, saved in `device-settings.json`.
 * - Before the first save, the defaults: no active dashboard, the saved dashboards in the order
 *   of the store, `es-AR` and the system time zone [PROPOSED, ADR-0018].
 * - At start-up the order is made to agree with the saved dashboards (a crash between the save of
 *   a dashboard and the save of the settings): unknown and duplicate ids are removed and missing
 *   dashboards go to the end. This changes only the memory; the next change writes it
 *   [PROPOSED, ADR-0018].
 * - `dashboard.changed` of a dashboard that is not in the order puts it at the end.
 * - `dashboard.deleted` removes the dashboard from the order. If it was the active dashboard, the
 *   active dashboard becomes `null` and the service emits `dashboard.activate` with the next
 *   dashboard in the order (after the last one, the first one) through `dispatch`. Only the
 *   handler (card 1.23) saves the new active dashboard (AGENTS.md rule 8), and only if no
 *   dashboard is active when the command runs: a command that waited before it in the dispatcher
 *   can activate a dashboard first. If no dashboard remains, nothing is emitted
 *   [PROPOSED, ADR-0018]. A dispatch with `ok: false` is reported.
 * - The reactions to the bus events run one at a time, dispatch included, so a second delete sees
 *   the dashboard that the first one activated. If the write of a reaction fails, the memory still
 *   agrees with the saved dashboards, the error is reported, and the next change writes again.
 * - A change that gives the settings that are already in the file does not write the file (SD
 *   card wear).
 * No Singleton: the composition root makes one instance and injects it.
 */
export function createDeviceSettingsService(options: DeviceSettingsServiceOptions): DeviceSettingsService {
  const { repository, bus, dispatch } = options;
  const saved = repository.get();
  const known = options.dashboards.list().map((dashboard) => dashboard.id);
  const savedOrder = [...new Set(saved?.dashboardOrder ?? [])];
  const order = [...savedOrder.filter((id) => known.includes(id)), ...known.filter((id) => !savedOrder.includes(id))];
  const active = saved?.activeDashboardId ?? null;
  let current: DeviceSettings = {
    activeDashboardId: active !== null && order.includes(active) ? active : null,
    dashboardOrder: order,
    locale: saved?.locale ?? DEFAULT_LOCALE,
    timeZone: saved?.timeZone ?? options.systemTimeZone(),
  };

  /** `true` when the memory has a change that the file does not have yet. */
  let pending = saved !== null && !sameSettings(current, saved);

  let queue: Promise<void> = Promise.resolve();
  let reactionChain: Promise<void> = Promise.resolve();
  const reactions = new Set<Promise<void>>();

  /**
   * Runs `change` after the earlier changes; `change` gives the new settings, or `undefined` for
   * no change. A reaction (`keepOnFailure`) keeps its change in memory when the write fails; a
   * setter does not.
   */
  const enqueue = (change: (settings: DeviceSettings) => DeviceSettings | undefined, keepOnFailure = false): Promise<void> => {
    const run = queue.then(async () => {
      const next = change(current) ?? current;
      if (!pending && sameSettings(next, current)) return;
      const parsed = deviceSettingsFileSchema.safeParse(next);
      if (!parsed.success) throw new RangeError(`Invalid device settings: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
      if (keepOnFailure) {
        current = next;
        pending = true;
      }
      await repository.set(next);
      current = next;
      pending = false;
    });
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  /** Runs `work` after the earlier reactions, and tracks it for `settled()`. */
  const react = (work: () => Promise<void>): Promise<void> => {
    const run = reactionChain.then(work);
    reactionChain = run.then(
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

  const onChanged = (id: DashboardId) =>
    enqueue((settings) => (settings.dashboardOrder.includes(id) ? undefined : { ...settings, dashboardOrder: [...settings.dashboardOrder, id] }), true);

  const onDeleted = async (id: DashboardId) => {
    const errors: unknown[] = [];
    let activate: DashboardId | null = null;
    try {
      await enqueue((settings) => {
        const index = settings.dashboardOrder.indexOf(id);
        if (index === -1) return undefined;
        const dashboardOrder = settings.dashboardOrder.filter((other) => other !== id);
        if (settings.activeDashboardId !== id) return { ...settings, dashboardOrder };
        // The next one is at the same index after the removal; after the last one, the first one.
        activate = dashboardOrder.length === 0 ? null : (dashboardOrder[index % dashboardOrder.length] as DashboardId);
        return { ...settings, dashboardOrder, activeDashboardId: null };
      }, true);
    } catch (error) {
      errors.push(error);
    }
    // Also after a failed write: the memory no longer has the deleted dashboard.
    // Outside the queue: the handler of the command calls `setActiveDashboard`, which waits in it.
    if (activate !== null) {
      try {
        const result = await dispatch({ type: 'dashboard.activate', id: activate }, 'system');
        if (!result.ok) errors.push(new Error(`dashboard.activate ${activate} failed: ${result.code}: ${result.message}`));
      } catch (error) {
        errors.push(error);
      }
    }
    throwErrors(errors);
  };

  const unsubscribeChanged = bus.subscribe('dashboard.changed', (event) => react(() => onChanged(event.id)));
  const unsubscribeDeleted = bus.subscribe('dashboard.deleted', (event) => react(() => onDeleted(event.id)));

  const change = async (apply: (settings: DeviceSettings) => DeviceSettings | undefined): Promise<void> => {
    await enqueue(apply);
  };

  return {
    get: () => structuredClone(current),
    setActiveDashboard: (id) =>
      change((settings) => {
        if (id !== null && !settings.dashboardOrder.includes(id)) throw new UnknownDashboardError(id);
        return { ...settings, activeDashboardId: id };
      }),
    setActiveDashboardIfNone: async (id) => {
      let saved = false;
      await change((settings) => {
        if (settings.activeDashboardId !== null) return undefined;
        if (!settings.dashboardOrder.includes(id)) throw new UnknownDashboardError(id);
        saved = true;
        return { ...settings, activeDashboardId: id };
      });
      return saved;
    },
    stepActiveDashboard: async (offset) => {
      let target: DashboardId | null = null;
      await change((settings) => {
        const order = settings.dashboardOrder;
        if (order.length === 0) return undefined;
        const index = settings.activeDashboardId === null ? -1 : order.indexOf(settings.activeDashboardId);
        const next = index === -1 ? (offset === 1 ? 0 : order.length - 1) : (index + offset + order.length) % order.length;
        target = order[next] as DashboardId;
        return { ...settings, activeDashboardId: target };
      });
      return target;
    },
    setDashboardOrder: (input) => {
      const dashboardOrder = [...input];
      return change((settings) => {
        if (!sameMembers(dashboardOrder, settings.dashboardOrder)) throw new RangeError('The order must have each dashboard exactly one time');
        return { ...settings, dashboardOrder };
      });
    },
    setLocale: (locale) => change((settings) => ({ ...settings, locale })),
    setTimeZone: (timeZone) => change((settings) => ({ ...settings, timeZone })),
    settled: async () => {
      while (reactions.size > 0) await Promise.allSettled([...reactions]);
      await queue;
    },
    stop: () => {
      unsubscribeChanged();
      unsubscribeDeleted();
    },
  };
}
