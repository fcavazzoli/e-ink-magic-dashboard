import { createHash, randomUUID } from 'node:crypto';

import {
  createCoordinatorContext,
  decideRedraw,
  initialCoordinatorState,
  readInstance,
  resolveSlots,
  transition,
  type CoordinatorContext,
  type CoordinatorEffect,
  type CoordinatorInput,
  type CoordinatorState,
  type ProviderCatalog,
  type ResolvedInstanceSlots,
  type ShownTile,
} from '@magicdashboard/core';
import { diffBounds, onlyCodes, packWindow, patchWindow, planWindow, type DisplayDevice } from '@magicdashboard/display';
import { renderDashboard, type Rasterize, type RendererFont } from '@magicdashboard/renderer';
import type { Timers } from '@magicdashboard/sdk/provider';
import type { Assets, WidgetRegistry } from '@magicdashboard/sdk/widget';
import {
  isOnPanel,
  type Clock,
  type Ctx,
  type Dashboard,
  type DashboardId,
  type DisplayFailure,
  type Frame,
  type IndexedFrame,
  type PresentRequest,
  type Snapshot,
  type SnapshotKey,
  type Tile,
  type WidgetInstance,
  type WidgetInstanceId,
} from '@magicdashboard/types';

import type { EventBus, Unsubscribe } from '../bus/event-bus.js';
import type { Logger } from '../logger/logger.js';
import type { DashboardRepository, DeviceSettings, LastRefreshRepository } from '../store/repositories.js';

/**
 * The reasons that the executor gives to `render.failed`, `present.failed` and `sleep.failed`.
 * The transition publishes them in `refresh.failed`, so they go to the bus and to the editor:
 * they are fixed codes, never the text of an error (AGENTS.md rule 9). The error itself goes
 * only to the log line of the render [PROPOSED, ADR-0018].
 */
export const COORDINATOR_FAILURE_REASONS = {
  render: 'render_failed',
  present: 'present_failed',
  sleep: 'sleep_failed',
} as const;

const MINUTE_MS = 60_000;

/** The failure of an adapter that has no `failureOf` (card 2.14). */
const UNKNOWN_FAILURE: DisplayFailure = { kind: 'other', code: 'unknown' };

export type CoordinatorOptions<F extends Frame | IndexedFrame> = {
  /**
   * The one display of the device: the pure profile and the adapter (ADR-0012). The coordinator
   * is the only module that has the adapter (INV-015). The theme, `toPalette`, `encode` and the
   * refresh policy all come from this profile (AGENTS.md rule 6).
   */
  device: DisplayDevice<F>;
  clock: Clock;
  /** The timer port of `@magicdashboard/sdk/provider`, on the monotonic time of `clock`. */
  timers: Timers;
  bus: EventBus;
  logger: Logger;
  /** `last-refresh.json` (card 1.14): the cooldown after a restart of the process. */
  lastRefresh: LastRefreshRepository;
  dashboards: Pick<DashboardRepository, 'get'>;
  /** The device settings (card 1.18): the active dashboard at start-up, `locale` and `timeZone` of `ctx`. */
  settings: { get(): DeviceSettings };
  /** The snapshot store (card 1.19): the snapshots at the time of the render. */
  snapshots: { list(): readonly Snapshot[] };
  registry: WidgetRegistry;
  providers: ProviderCatalog;
  /** The result of `loadFonts()` of the renderer: the same list for each render. */
  fonts: readonly RendererFont[];
  rasterize: Rasterize;
  /** The `Assets` of one widget: the composition root gives `resolverFor` of the image cache (card 1.20) as `resolve`. */
  assetsFor: (instance: WidgetInstance) => Assets;
  /** Default: 10 000 (ADR-0005) [PROPOSED]. */
  coalesceMs?: number;
  /** Default: [180 000, 360 000, 720 000] (ADR-0005) [PROPOSED]. */
  backoffMs?: readonly number[];
  /** Default: `randomUUID`. */
  newRenderId?: () => string;
};

export type RefreshCoordinator<F extends Frame | IndexedFrame> = {
  /**
   * Calls `adapter.initialize()`, then sends `boot` with the last persisted refresh and the keys
   * of the active dashboard, and starts to listen to the bus. If `initialize()` rejects, `start()`
   * rejects with that error and the coordinator does nothing. If the start-up state cannot be read
   * after `initialize()`, the coordinator calls `adapter.dispose()` and `start()` rejects. After
   * `stop()`, `start()` rejects and does not touch the display [PROPOSED, ADR-0018].
   */
  start(): Promise<void>;
  /**
   * The shutdown (SIGTERM, the composition root calls it). An operation in progress ends first
   * (a `present()` is never cut); then `sleep()`, then `adapter.dispose()`. Resolves when the
   * coordinator is `STOPPED` and the writes of `last-refresh.json` are complete. A second call
   * gives the same promise.
   */
  stop(): Promise<void>;
  /** The state of the transition (for the API, card 1.25). */
  state(): CoordinatorState;
  /** The final frame (after `toPalette`) of the last successful `present()`, for a future `diffBounds` (ADR-0017). */
  lastPresentedFrame(): F | null;
  /** Resolves when no input waits and no effect (render, present, sleep, write) is in progress. */
  settled(): Promise<void>;
};

/** The render context: the wall-clock time rounded down to the minute, `null` with an unsynced clock (architecture §5). */
export const renderContextOf = (clock: Pick<Clock, 'isWallTimeSynced' | 'wallNow'>, settings: Pick<DeviceSettings, 'locale' | 'timeZone'>): Ctx => {
  const { locale, timeZone } = settings;
  if (!clock.isWallTimeSynced()) return { now: null, locale, timeZone };
  const ms = clock.wallNow().getTime();
  return { now: new Date(ms - (((ms % MINUTE_MS) + MINUTE_MS) % MINUTE_MS)), locale, timeZone };
};

/**
 * The context of `resolveSlots` (card 2.17) [PROPOSED, ADR-0018]: the render context, but `now`
 * is the exact wall-clock time. The age of the data (`ok` or `stale`) must not use the minute of
 * the render context: `snapshot.stale` comes at the exact age, and a render later in the same
 * minute would still see `ok`, give the same frame and present nothing, so the stale badge would
 * not show until the next change of the data (never while offline).
 */
export const slotContextOf = (renderContext: Ctx, clock: Pick<Clock, 'wallNow'>): Ctx =>
  // From the render context of the same render: the two never disagree on a synced clock, the locale or the time zone.
  renderContext.now === null ? renderContext : { ...renderContext, now: clock.wallNow() };

/** The bytes of a final frame: the RGB pixels or the palette indices. */
const frameBytes = (frame: Frame | IndexedFrame): Uint8Array => (frame.kind === 'rgb' ? frame.pixels : frame.indices);

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** One tile that the panel shows: its data and its pixels (ADR-0031 [PROPOSED]). */
type ShownEntry = ShownTile & { readonly tile: Tile };

/**
 * The instance as it is drawn: another value of one of these fields draws all its new data. The
 * render context is part of it: a widget draws other pixels with an unsynced clock (no time, other
 * hours), so the first render after the clock sync must not keep the tiles of the unsynced frame.
 */
const signatureOf = (instance: WidgetInstance, ctx: Ctx): string =>
  JSON.stringify([instance, ctx.now === null, ctx.locale, ctx.timeZone]);

const sameTile = (a: Tile, b: Tile): boolean =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.zIndex === b.zIndex && Buffer.from(a.rgba.buffer, a.rgba.byteOffset, a.rgba.byteLength).equals(b.rgba);

/**
 * The executor of the refresh coordinator (card 1.22b, ADR-0005). The pure `transition` of
 * `core` decides; this module runs its effects and sends each result back as an input:
 * - the inputs go through one FIFO queue, one transition at a time, with `nowMono` =
 *   `clock.monotonicNow()` (AGENTS.md rule 13);
 * - `render` makes the `slots` with the snapshots of that time, renders, applies `toPalette`,
 *   hashes the final frame (sha256) and `encode`s it; `present` and `sleep` call the adapter;
 *   each of them always gives exactly one result input, also when it throws;
 * - `announceSchedule` publishes `refresh.scheduled` with the wall-clock time (or `null`);
 * - `persistLastRefresh` saves `{ bootId, endMono }`; `stopped` calls `adapter.dispose()`;
 * - `dashboard.activated`, and `dashboard.changed`/`dashboard.deleted` of the active dashboard,
 *   become `active.updated` with the keys of the new dashboard;
 * - each log line of a render (also of its present and sleep) has its `renderId`;
 * - after each render and each present, it publishes `render.finished` and `present.finished`
 *   with the monotonic duration, and for a failed present the kind and code of `failureOf` of
 *   the device (card 2.14), before the result input.
 * The coordinator is the only module that touches the display (AGENTS.md rule 5). No
 * Singleton: the composition root (card 1.24) makes one instance and injects it.
 */
export function createCoordinator<F extends Frame | IndexedFrame>(options: CoordinatorOptions<F>): RefreshCoordinator<F> {
  const { device, clock, timers, bus, logger } = options;
  const { profile, adapter } = device;
  /** The kind and the fixed code of an adapter error, for `present.finished`; a classifier that throws gives `unknown`. */
  const failureOf = (error: unknown): DisplayFailure => {
    try {
      return device.failureOf?.(error) ?? UNKNOWN_FAILURE;
    } catch {
      return UNKNOWN_FAILURE;
    }
  };
  /** The time of an operation that started at `startMono`, on the monotonic clock (AGENTS.md rule 13). */
  const since = (startMono: number) => Math.max(0, clock.monotonicNow() - startMono);
  const newRenderId = options.newRenderId ?? randomUUID;

  let state: CoordinatorState = initialCoordinatorState;
  let ctx: CoordinatorContext = createCoordinatorContext({
    policy: profile.refreshPolicy,
    ...(options.coalesceMs === undefined ? {} : { coalesceMs: options.coalesceMs }),
    ...(options.backoffMs === undefined ? {} : { backoffMs: options.backoffMs }),
  });

  const inputs: CoordinatorInput[] = [];
  let dispatching = false;
  const work = new Set<Promise<void>>();
  let cancelTimer: (() => void) | null = null;
  let unsubscribes: Unsubscribe[] = [];
  /** The logger of the job in progress: a render, its present and its sleep. */
  let jobLog: Logger = logger;
  /** The final frame of the last render, and of the last successful present. */
  let renderedFrame: F | null = null;
  let presentedFrame: F | null = null;
  // The windowed refresh and the redraw rules (ADR-0031 [PROPOSED]): what the last render made
  // (the RGB frame, the frame after a partial refresh, the tiles) and what the panel shows.
  let rendered: {
    rgb: Frame;
    hash: string;
    partial: { frame: F; hash: string } | null;
    tiles: ReadonlyMap<WidgetInstanceId, ShownEntry>;
  } | null = null;
  let presented: { rgb: Frame; hash: string } | null = null;
  let shown: ReadonlyMap<WidgetInstanceId, ShownEntry> = new Map();

  let starting: Promise<void> | null = null;
  let started = false;
  let stopping: Promise<void> | null = null;
  let resolveStopped: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    resolveStopped = resolve;
  });

  /** Writes a log line; a logger that throws must not stop the state machine (each effect gives its result). */
  const quietly = (write: () => void) => {
    try {
      write();
    } catch {
      // Nothing more can be done: the log is not available.
    }
  };

  /** Tracks an asynchronous effect for `settled()` and `stop()`. It never rejects. */
  const track = (task: Promise<void>) => {
    const run = task.catch((error: unknown) => quietly(() => logger.error({ err: error }, 'coordinator: an effect failed after its result')));
    work.add(run);
    void run.finally(() => work.delete(run));
  };

  const dispatch = (input: CoordinatorInput) => {
    inputs.push(input);
    if (dispatching) return;
    dispatching = true;
    try {
      // A throw drops only that input or that effect: the queue always drains, and the other
      // effects of the transition (for example a `sleep`) still run [PROPOSED, ADR-0018].
      for (let next = inputs.shift(); next !== undefined; next = inputs.shift()) {
        let result: ReturnType<typeof transition>;
        try {
          result = transition(state, ctx, next, clock.monotonicNow());
        } catch (error) {
          quietly(() => logger.error({ err: error, input: next.type }, 'coordinator: the transition failed, the input is dropped'));
          continue;
        }
        state = result.state;
        ctx = result.ctx;
        for (const effect of result.effects) {
          try {
            run(effect);
          } catch (error) {
            quietly(() => logger.error({ err: error, effect: effect.type }, 'coordinator: an effect failed'));
          }
        }
      }
    } finally {
      dispatching = false;
    }
  };

  const keysOf = (dashboard: Dashboard): SnapshotKey[] => {
    const keys = new Set<SnapshotKey>();
    for (const instance of dashboard.widgets) {
      // A widget on the pasteboard is not on the panel (ADR-0026): a change of its data must not
      // cost an e-paper refresh. The scheduler still requests its data, for the editor.
      if (!isOnPanel(instance.layout)) continue;
      let view: ReturnType<typeof readInstance>;
      try {
        view = readInstance(instance, { registry: options.registry, providers: options.providers });
      } catch (error) {
        // A capability transform that throws: this instance has no keys, the other ones keep theirs.
        quietly(() => logger.warn({ err: error, instanceId: instance.instanceId }, 'the bindings of a widget cannot be read: its keys are ignored'));
        continue;
      }
      if (view.status === 'not-available') continue;
      for (const slot of Object.values(view.slots)) {
        for (const usable of Array.isArray(slot) ? slot : [slot]) if (usable !== null) keys.add(usable.key);
      }
    }
    return [...keys];
  };

  /** The active dashboard and its keys; a dashboard that is not in the store counts as no dashboard. */
  const activeOf = (id: DashboardId | null): { activeDashboardId: DashboardId | null; activeKeys: SnapshotKey[] } => {
    const dashboard = id === null ? undefined : options.dashboards.get(id);
    return dashboard === undefined ? { activeDashboardId: null, activeKeys: [] } : { activeDashboardId: dashboard.id, activeKeys: keysOf(dashboard) };
  };

  /**
   * The data of each tile with the redraw rules of its widget (ADR-0031 [PROPOSED]), and the
   * tiles that keep the pixels that the panel shows. `force` releases all the rules.
   */
  const applyRedrawRules = (dashboard: Dashboard, slots: ReadonlyMap<WidgetInstanceId, ResolvedInstanceSlots>, renderContext: Ctx, force: boolean) => {
    const nowMono = clock.monotonicNow();
    const effective = new Map(slots);
    const reuse = new Map<WidgetInstanceId, Tile>();
    for (const instance of dashboard.widgets) {
      const next = slots.get(instance.instanceId);
      // A tile that is not on the panel, or a "not available" tile (no slots), has no rule.
      if (!isOnPanel(instance.layout) || next === undefined) continue;
      const before = shown.get(instance.instanceId);
      const decision = decideRedraw({
        rule: options.registry.get(instance.widgetType)?.redraw,
        shown: before,
        signature: signatureOf(instance, renderContext),
        next,
        nowMono,
        release: force,
      });
      if (decision.kind === 'hold' && before !== undefined) {
        reuse.set(instance.instanceId, before.tile);
        effective.set(instance.instanceId, before.slots);
      } else if (decision.kind === 'draw') {
        effective.set(instance.instanceId, decision.slots);
      }
    }
    const tiles = new Map<WidgetInstanceId, ShownEntry>();
    const onTile = (instanceId: WidgetInstanceId, tile: Tile) => {
      const before = shown.get(instanceId);
      if (before !== undefined && reuse.get(instanceId) === tile) {
        tiles.set(instanceId, before);
        return;
      }
      const instance = dashboard.widgets.find((candidate) => candidate.instanceId === instanceId);
      tiles.set(instanceId, {
        signature: instance === undefined ? '' : signatureOf(instance, renderContext),
        slots: effective.get(instanceId) ?? {},
        // The hold counts from the last refresh that changed the pixels of the tile.
        changedAtMono: before !== undefined && sameTile(before.tile, tile) ? before.changedAtMono : nowMono,
        tile,
      });
    };
    return { effective, reuse, tiles, onTile };
  };

  /**
   * The partial refresh of a frame (ADR-0031 [PROPOSED]): the window around the pixels that are
   * different from the frame on the panel, or `null` for a full refresh. `same` is true when no
   * pixel is different.
   */
  const partialOf = (rgb: Frame, final: F): { same: true } | { same: false; partial: { frame: F; hash: string; request: Extract<PresentRequest, { mode: 'partial' }> } | null } => {
    const caps = profile.capabilities.partial;
    if (caps === false || presented === null || presentedFrame === null || final.kind !== 'indexed' || presentedFrame.kind !== 'indexed') {
      return { same: false, partial: null };
    }
    const changed = diffBounds(presented.rgb, rgb);
    if (changed === null) return { same: true };
    const window = planWindow(changed, caps, { width: final.width, height: final.height });
    if (window === null) return { same: false, partial: null };
    // The panel keeps its pixels outside the window: the dithering of the new frame there is not shown.
    const after = patchWindow(presentedFrame, final, window);
    return {
      same: false,
      partial: {
        frame: after as F,
        hash: sha256(after.indices),
        request: { mode: 'partial', region: window, bytes: packWindow(final, window), fast: caps.fastCodes === undefined ? false : onlyCodes(final, window, caps.fastCodes) },
      },
    };
  };

  const render = async (dashboardId: DashboardId, force: boolean) => {
    let log = logger;
    let input: CoordinatorInput;
    const startMono = clock.monotonicNow();
    try {
      log = logger.child({ renderId: newRenderId() });
      jobLog = log;
      quietly(() => log.info({ dashboardId }, 'render started'));
      const dashboard = options.dashboards.get(dashboardId);
      if (dashboard === undefined) throw new Error(`The dashboard ${dashboardId} is not in the store`);
      const renderContext = renderContextOf(clock, options.settings.get());
      // The snapshots of this moment: a `snapshot.updated` of the coalescing window is in the frame.
      const snapshots = new Map(options.snapshots.list().map((snapshot) => [snapshot.key, snapshot]));
      const resolved = resolveSlots(dashboard, snapshots, { registry: options.registry, providers: options.providers, ctx: slotContextOf(renderContext, clock) });
      const redraw = applyRedrawRules(dashboard, resolved, renderContext, force);
      const frame = await renderDashboard(dashboard, redraw.effective, {
        registry: options.registry,
        theme: profile.theme,
        fonts: options.fonts,
        assetsFor: options.assetsFor,
        ctx: renderContext,
        rasterize: options.rasterize,
        // The error can contain secrets: only the instance id goes to the log.
        onTileError: (instanceId) => quietly(() => log.warn({ instanceId }, 'a widget failed: its box shows the error tile')),
        reuse: redraw.reuse,
        onTile: redraw.onTile,
      });
      const final = profile.toPalette(frame);
      const window = partialOf(frame, final);
      // No pixel is different from the panel: the hash of the panel, so the transition skips it.
      const hash = window.same && presented !== null ? presented.hash : sha256(frameBytes(final));
      const bytes = profile.encode(final);
      const partial = window.same ? null : window.partial;
      renderedFrame = final;
      rendered = { rgb: frame, hash, partial: partial === null ? null : { frame: partial.frame, hash: partial.hash }, tiles: redraw.tiles };
      quietly(() => log.info({ hash, held: redraw.reuse.size, window: partial?.request.region ?? null }, 'render done'));
      input = {
        type: 'render.done',
        hash,
        request: { mode: 'full', bytes },
        ...(partial === null ? {} : { partial: { hash: partial.hash, request: partial.request } }),
      };
    } catch (error) {
      quietly(() => log.error({ err: error }, 'render failed'));
      input = { type: 'render.failed', reason: COORDINATOR_FAILURE_REASONS.render };
    }
    // Before the input: the metrics (card 2.14) get it before the `refresh.*` event of this job.
    bus.publish({ type: 'render.finished', ok: input.type === 'render.done', durationMs: since(startMono) });
    dispatch(input);
    // The `present` (and the `sleep` of a shutdown) took the job logger synchronously in
    // `dispatch`. With no present (a failure, or an equal frame that is skipped), the next lines
    // are not of this render.
    if (state.name !== 'PRESENTING') jobLog = logger;
  };

  const present = async (request: Extract<CoordinatorEffect, { type: 'present' }>['request']) => {
    const log = jobLog;
    const job = rendered;
    const partial = request.mode === 'partial' ? job?.partial ?? null : null;
    const presenting = partial === null ? renderedFrame : partial.frame;
    let input: CoordinatorInput;
    let failure: DisplayFailure | null = null;
    const startMono = clock.monotonicNow();
    try {
      quietly(() => log.info(request.mode === 'partial' ? { mode: 'partial', region: request.region, fast: request.fast } : { mode: 'full' }, 'present started'));
      await adapter.present(request);
      presentedFrame = presenting;
      if (job !== null) {
        presented = { rgb: job.rgb, hash: partial === null ? job.hash : partial.hash };
        shown = job.tiles;
      }
      quietly(() => log.info('present done'));
      input = { type: 'present.done' };
    } catch (error) {
      // The content of the panel is not known (the transition marks `lastPresented` invalid).
      presentedFrame = null;
      presented = null;
      failure = failureOf(error);
      quietly(() => log.error({ err: error, failure }, 'present failed'));
      input = { type: 'present.failed', reason: COORDINATOR_FAILURE_REASONS.present };
    }
    // Before the input: the metrics (card 2.14) get it before the `refresh.*` event of this job.
    bus.publish({ type: 'present.finished', ok: failure === null, durationMs: since(startMono), failure });
    dispatch(input);
  };

  const sleep = async () => {
    const log = jobLog;
    let input: CoordinatorInput;
    try {
      await adapter.sleep();
      quietly(() => log.info('display asleep'));
      input = { type: 'sleep.done' };
    } catch (error) {
      // The content of the panel is not known (the transition marks `lastPresented` invalid).
      presentedFrame = null;
      presented = null;
      quietly(() => log.error({ err: error }, 'display sleep failed'));
      input = { type: 'sleep.failed', reason: COORDINATOR_FAILURE_REASONS.sleep };
    }
    // The next job gets its own logger.
    jobLog = logger;
    dispatch(input);
  };

  const persistLastRefresh = async (endMono: number) => {
    const log = jobLog;
    try {
      await options.lastRefresh.set({ bootId: clock.bootId(), endMono });
    } catch (error) {
      quietly(() => log.error({ err: error }, 'last refresh not saved'));
    }
  };

  const finish = async () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    unsubscribes = [];
    cancelTimer?.();
    cancelTimer = null;
    try {
      await adapter.dispose();
    } catch (error) {
      quietly(() => logger.error({ err: error }, 'display dispose failed'));
    }
    quietly(() => logger.info('coordinator stopped'));
    resolveStopped();
  };

  const setTimer = (atMono: number) => {
    cancelTimer?.();
    cancelTimer = timers.after(Math.max(0, atMono - clock.monotonicNow()), () => {
      cancelTimer = null;
      dispatch({ type: 'timer.fired' });
    });
  };

  const announce = (atMono: number | null) => {
    const at = atMono === null || !clock.isWallTimeSynced() ? null : new Date(clock.wallNow().getTime() + (atMono - clock.monotonicNow())).toISOString();
    bus.publish({ type: 'refresh.scheduled', at });
  };

  function run(effect: CoordinatorEffect): void {
    switch (effect.type) {
      case 'render':
        track(render(effect.dashboardId, effect.force));
        return;
      case 'present':
        track(present(effect.request));
        return;
      case 'sleep':
        track(sleep());
        return;
      case 'setTimer':
        setTimer(effect.atMono);
        return;
      case 'cancelTimer':
        cancelTimer?.();
        cancelTimer = null;
        return;
      case 'announceSchedule':
        announce(effect.atMono);
        return;
      case 'publish':
        bus.publish(effect.event);
        return;
      case 'persistLastRefresh':
        track(persistLastRefresh(effect.endMono));
        return;
      case 'stopped':
        track(finish());
        return;
    }
  }

  /** The dashboard events become `active.updated` (ADR-0005), only after `boot`. */
  const onDashboardEvent = (id: DashboardId, kind: 'activated' | 'changed' | 'deleted') => {
    if (kind !== 'activated' && id !== ctx.activeDashboardId) return;
    let active: ReturnType<typeof activeOf>;
    try {
      active = kind === 'deleted' ? activeOf(null) : activeOf(id);
    } catch (error) {
      // The store cannot give the dashboard: it stays the active one with no keys, and its render
      // gives `render.failed` if the store still fails [PROPOSED, ADR-0018].
      quietly(() => logger.error({ err: error, dashboardId: id }, 'the active dashboard cannot be read: it has no keys'));
      active = { activeDashboardId: id, activeKeys: [] };
    }
    dispatch({ type: 'active.updated', ...active });
  };

  const boot = async () => {
    try {
      await adapter.initialize();
    } catch (error) {
      quietly(() => logger.error({ err: error }, 'display initialize failed: the coordinator does not start'));
      throw error;
    }
    let saved: ReturnType<LastRefreshRepository['get']>;
    let active: ReturnType<typeof activeOf>;
    try {
      // One synchronous block with the `boot` below: the `boot` payload is the state of the store
      // at this moment, and the next dashboard event comes after it (ADR-0018, transition case 13).
      saved = options.lastRefresh.get();
      active = activeOf(options.settings.get().activeDashboardId);
    } catch (error) {
      // The display was initialized: release it (the GPIO and SPI lines) before `start()` rejects.
      quietly(() => logger.error({ err: error }, 'the coordinator cannot read its start-up state: it does not start'));
      try {
        await adapter.dispose();
      } catch (disposeError) {
        quietly(() => logger.error({ err: disposeError }, 'display dispose failed'));
      }
      throw error;
    }
    unsubscribes = [
      bus.subscribe('snapshot.updated', (event) => dispatch(event)),
      bus.subscribe('snapshot.stale', (event) => dispatch(event)),
      bus.subscribe('refresh.requested', (event) => dispatch(event)),
      // The frame drawn with an unsynced clock has the "time not synced" indicator and no data
      // ages: one refresh that is not forced (coalescing and cooldown apply) draws it again with
      // the synced clock, also when no data changes (card 2.3) [PROPOSED, ADR-0018].
      bus.subscribe('time.synced', () => dispatch({ type: 'refresh.requested', force: false })),
      bus.subscribe('dashboard.activated', (event) => onDashboardEvent(event.id, 'activated')),
      bus.subscribe('dashboard.changed', (event) => onDashboardEvent(event.id, 'changed')),
      bus.subscribe('dashboard.deleted', (event) => onDashboardEvent(event.id, 'deleted')),
    ];
    started = true;
    quietly(() => logger.info({ profile: profile.id, activeDashboardId: active.activeDashboardId }, 'coordinator started'));
    dispatch({
      type: 'boot',
      ...active,
      lastRefresh: saved === null ? null : { sameBoot: saved.bootId === clock.bootId(), endMono: saved.endMono },
    });
  };

  const settled = async () => {
    while (work.size > 0 || inputs.length > 0) await Promise.allSettled([...work]);
  };

  return {
    start() {
      // After `stop()`, the coordinator never starts: it does not touch the display.
      starting ??= stopping === null ? boot() : Promise.reject(new Error('The coordinator is stopped: it cannot start'));
      return starting;
    },
    stop() {
      stopping ??= (async () => {
        if (starting !== null) await starting.catch(() => undefined);
        if (!started) return;
        dispatch({ type: 'shutdown' });
        await stopped;
        await settled();
      })();
      return stopping;
    },
    state: () => state,
    lastPresentedFrame: () => presentedFrame,
    settled,
  };
}
