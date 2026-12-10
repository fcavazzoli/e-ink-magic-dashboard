import type { DashboardId, DomainEvent, PresentRequest, RefreshPolicy, SnapshotKey } from '@magicdashboard/types';

// Refresh coordinator: the pure transition function of ADR-0005 (card 1.22a). It decides when
// to refresh the panel. It runs nothing: it gives the next state, the next context and the
// effects as descriptions. The executor (card 1.22b, `apps/server`) runs the effects and sends
// each result back as an input. All time is monotonic (`nowMono`, AGENTS.md rule 13): the wall
// clock never comes into this function.

export type RefreshReason = 'data' | 'dashboard' | 'manual' | 'maintenance' | 'boot';
export type Pending = { force: boolean; reason: RefreshReason; sinceMono: number };

export type CoordinatorState =
  | { name: 'BOOTING' } // before the `boot` input
  | { name: 'IDLE' }
  | { name: 'WAITING' } // a request is pending; waits for coalescing and cooldown
  | { name: 'PREPARING'; job: Pending } // render + toPalette + encode (the executor does it)
  | { name: 'PRESENTING'; job: Pending; hash: string; mode: PresentRequest['mode'] } // adapter.present()
  | { name: 'SLEEPING'; after: 'ok' | 'failed' | 'shutdown' }
  | { name: 'RECOVERING' } // backoff wait
  | { name: 'DEGRADED' }
  | { name: 'STOPPED' };

export type TimerPurpose = 'due' | 'backoff' | 'maintenance';

export type CoordinatorContext = {
  policy: RefreshPolicy;
  coalesceMs: number; // 10 000 [PROPOSED]
  backoffMs: readonly number[]; // [180_000, 360_000, 720_000] [PROPOSED]
  activeDashboardId: DashboardId | null;
  activeKeys: ReadonlySet<SnapshotKey>;
  pending: Pending | null; // coalesced requests that did not start yet
  lastPresentEndMono: number | null; // end of the last present() (ok or failed): base of the cooldown
  lastPresented: { hash: string; valid: boolean } | null;
  partialsSinceFull: number; // partial refreshes since the last full refresh (ADR-0031 [PROPOSED])
  lastFullEndMono: number | null; // end of the last full refresh of this process: null = the next one is full
  attempt: number; // consecutive failures (render or present)
  timer: { atMono: number; purpose: TimerPurpose } | null; // only one timer
  shutdownRequested: boolean;
};

export type CoordinatorInput =
  | {
      type: 'boot';
      activeDashboardId: DashboardId | null;
      activeKeys: readonly SnapshotKey[];
      lastRefresh: { sameBoot: boolean; endMono: number } | null;
    }
  | { type: 'active.updated'; activeDashboardId: DashboardId | null; activeKeys: readonly SnapshotKey[] }
  | Extract<DomainEvent, { type: 'snapshot.updated' | 'snapshot.stale' | 'refresh.requested' }>
  | { type: 'timer.fired' }
  | {
      type: 'render.done';
      hash: string; // hash of the final frame (after toPalette)
      request: PresentRequest; // the full refresh
      // A partial refresh of the same frame, when the profile can do one (ADR-0031 [PROPOSED]):
      // `hash` is the hash of what the panel shows after it.
      partial?: { hash: string; request: Extract<PresentRequest, { mode: 'partial' }> };
    }
  | { type: 'render.failed'; reason: string }
  | { type: 'present.done' }
  | { type: 'present.failed'; reason: string } // includes the BUSY timeout
  | { type: 'sleep.done' }
  | { type: 'sleep.failed'; reason: string } // it could not even cut PWR
  | { type: 'shutdown' };

export type CoordinatorEffect =
  | { type: 'render'; dashboardId: DashboardId; force: boolean } // with the snapshots of that time; `force` releases the redraw rules (ADR-0031)
  | { type: 'present'; request: PresentRequest }
  | { type: 'sleep' }
  | { type: 'setTimer'; atMono: number } // replaces the previous timer
  | { type: 'cancelTimer' }
  | { type: 'announceSchedule'; atMono: number | null } // the executor publishes refresh.scheduled with wall-clock time (or null)
  | { type: 'publish'; event: Extract<DomainEvent, { type: 'refresh.completed' | 'refresh.failed' }> }
  | { type: 'persistLastRefresh'; endMono: number } // together with clock.bootId()
  | { type: 'stopped' }; // the executor calls adapter.dispose()

export type TransitionResult = { state: CoordinatorState; ctx: CoordinatorContext; effects: CoordinatorEffect[] };

export type Transition = (
  state: CoordinatorState,
  ctx: CoordinatorContext,
  input: CoordinatorInput,
  nowMono: number,
) => TransitionResult;

/** The coalescing window of ADR-0005 [PROPOSED]. */
export const DEFAULT_COALESCE_MS = 10_000;
/** The backoffs of ADR-0005 [PROPOSED]: 1 attempt + 3 retries. */
export const DEFAULT_BACKOFF_MS: readonly number[] = Object.freeze([180_000, 360_000, 720_000]);

export type CoordinatorOptions = {
  policy: RefreshPolicy;
  coalesceMs?: number;
  backoffMs?: readonly number[];
};

/** The state before the `boot` input. */
export const initialCoordinatorState: CoordinatorState = Object.freeze({ name: 'BOOTING' });

/** The context before the `boot` input: no dashboard, no refresh, no timer. */
export const createCoordinatorContext = ({
  policy,
  coalesceMs = DEFAULT_COALESCE_MS,
  backoffMs = DEFAULT_BACKOFF_MS,
}: CoordinatorOptions): CoordinatorContext => ({
  policy,
  coalesceMs,
  backoffMs,
  activeDashboardId: null,
  activeKeys: new Set(),
  pending: null,
  lastPresentEndMono: null,
  lastPresented: null,
  partialsSinceFull: 0,
  lastFullEndMono: null,
  attempt: 0,
  timer: null,
  shutdownRequested: false,
});

// --- Helpers ----------------------------------------------------------------------------
// Each helper takes a context and gives a new one, with the effects that go with the change.

type Step = { ctx: CoordinatorContext; effects: CoordinatorEffect[] };
type Request = { force: boolean; reason: RefreshReason };

const result = (state: CoordinatorState, { ctx, effects }: Step): TransitionResult => ({ state, ctx, effects });
const ignore = (state: CoordinatorState, ctx: CoordinatorContext): TransitionResult => ({ state, ctx, effects: [] });

/**
 * The request that an input makes, or `null` (ADR-0005, "Definitions"). A snapshot event of a
 * key that is not in `activeKeys` is not a request. `refresh.requested` keeps its `force` (the
 * `display.refresh` handler always sends `true`) [PROPOSED, ADR-0018].
 */
const requestOf = (ctx: CoordinatorContext, input: CoordinatorInput): Request | null => {
  switch (input.type) {
    case 'refresh.requested':
      return { force: input.force, reason: 'manual' };
    case 'active.updated':
      return { force: false, reason: 'dashboard' };
    case 'snapshot.updated':
    case 'snapshot.stale':
      return ctx.activeKeys.has(input.key) ? { force: false, reason: 'data' } : null;
    default:
      return null;
  }
};

/** `active.updated` changes the active dashboard and its keys; the other inputs change nothing. */
const withActive = (ctx: CoordinatorContext, input: CoordinatorInput): CoordinatorContext =>
  input.type === 'active.updated'
    ? { ...ctx, activeDashboardId: input.activeDashboardId, activeKeys: new Set(input.activeKeys) }
    : ctx;

/** A context with a pending request. */
type WithPending = CoordinatorContext & { pending: Pending };

const coalesce = (ctx: CoordinatorContext, request: Request, nowMono: number): WithPending => ({
  ...ctx,
  pending: ctx.pending
    ? { ...ctx.pending, force: ctx.pending.force || request.force }
    : { force: request.force, reason: request.reason, sinceMono: nowMono },
});

/** `due(ctx)` of ADR-0005: the end of the coalescing window and of the cooldown. */
const due = (ctx: CoordinatorContext, pending: Pending): number => {
  const coalesced = pending.sinceMono + (pending.force ? 0 : ctx.coalesceMs);
  return ctx.lastPresentEndMono === null ? coalesced : Math.max(coalesced, ctx.lastPresentEndMono + ctx.policy.minIntervalMs);
};

/** `ctx.timer` and the timer effects always change together. */
const setTimer = (ctx: CoordinatorContext, atMono: number, purpose: TimerPurpose): Step => ({
  ctx: { ...ctx, timer: { atMono, purpose } },
  effects: [{ type: 'setTimer', atMono }],
});

const cancelTimer = (ctx: CoordinatorContext): Step => ({ ctx: { ...ctx, timer: null }, effects: [{ type: 'cancelTimer' }] });

const then = (step: Step, next: (ctx: CoordinatorContext) => Step): Step => {
  const after = next(step.ctx);
  return { ctx: after.ctx, effects: [...step.effects, ...after.effects] };
};

/** Go to `WAITING`: `setTimer(due)` + `announceSchedule(due)`. */
const toWaiting = (ctx: WithPending): TransitionResult => {
  const at = due(ctx, ctx.pending);
  return result({ name: 'WAITING' }, then(setTimer(ctx, at, 'due'), (next) => ({ ctx: next, effects: [{ type: 'announceSchedule', atMono: at }] })));
};

/**
 * The maintenance timer of `IDLE` and `DEGRADED`: `maintenanceEveryMs` after the last
 * `present()` (or after now). An overdue time stays (the timer fires at once and the force job
 * presents), except when an immediate fire cannot end in a present: in `IDLE` with no active
 * dashboard, and on entry to `DEGRADED`. There the base is now, so the coordinator does not loop
 * at one instant or retry without a pause [PROPOSED, ADR-0018].
 */
const maintenanceTimer = (ctx: CoordinatorContext, nowMono: number, rebase: boolean): Step => {
  const every = ctx.policy.maintenanceEveryMs;
  const withTimer =
    every === undefined
      ? cancelTimer(ctx)
      : (() => {
          const at = (ctx.lastPresentEndMono ?? nowMono) + every;
          return setTimer(ctx, rebase && at <= nowMono ? nowMono + every : at, 'maintenance');
        })();
  return then(withTimer, (next) => ({ ctx: next, effects: [{ type: 'announceSchedule', atMono: null }] }));
};

/** Go to `IDLE`: the maintenance timer (or `cancelTimer`) + `announceSchedule(null)`. */
const toIdle = (ctx: CoordinatorContext, nowMono: number): TransitionResult => result({ name: 'IDLE' }, maintenanceTimer(ctx, nowMono, ctx.activeDashboardId === null));

/**
 * Go to `DEGRADED`. A `force` request that arrived during the failed operation is not lost: it
 * leaves `DEGRADED` at once, as a `force` request in `DEGRADED` does (`attempt = 0` → `WAITING`)
 * [PROPOSED, ADR-0018].
 */
const toDegraded = (ctx: CoordinatorContext, nowMono: number): TransitionResult =>
  ctx.pending?.force === true
    ? toWaiting({ ...ctx, pending: ctx.pending, attempt: 0 })
    : result({ name: 'DEGRADED' }, maintenanceTimer(ctx, nowMono, true));

/** After an `ok` sleep or a skip: `WAITING` if there is a `pending`, if not `IDLE`. */
const toNext = (ctx: CoordinatorContext, nowMono: number): TransitionResult =>
  ctx.pending ? toWaiting({ ...ctx, pending: ctx.pending }) : toIdle(ctx, nowMono);

/** Failure: `attempt += 1` and `refresh.failed`. */
const fail = (ctx: CoordinatorContext, reason: string): Step => ({
  ctx: { ...ctx, attempt: ctx.attempt + 1 },
  effects: [{ type: 'publish', event: { type: 'refresh.failed', reason } }],
});

/**
 * Resume after a failure: `RECOVERING` with the backoff timer (never before the cooldown), or
 * `DEGRADED` when no retries are left. The coordinator also announces the time of the retry
 * [PROPOSED, ADR-0018].
 */
const resume = (step: Step, nowMono: number): TransitionResult => {
  const { ctx } = step;
  const backoff = ctx.backoffMs[ctx.attempt - 1];
  if (backoff === undefined) {
    const degraded = toDegraded(ctx, nowMono);
    return { ...degraded, effects: [...step.effects, ...degraded.effects] };
  }
  const cooldownEnd = ctx.lastPresentEndMono === null ? nowMono : ctx.lastPresentEndMono + ctx.policy.minIntervalMs;
  const at = Math.max(nowMono + backoff, cooldownEnd);
  return result(
    { name: 'RECOVERING' },
    then(then(step, (next) => setTimer(next, at, 'backoff')), (next) => ({ ctx: next, effects: [{ type: 'announceSchedule', atMono: at }] })),
  );
};

/**
 * Start a job: effect `render` → `PREPARING`. With no active dashboard, the job is dropped →
 * `IDLE`, and the failure count goes back to 0: the next dashboard starts with all its retries
 * [PROPOSED, ADR-0018].
 */
const startJob = (ctx: CoordinatorContext, job: Pending, nowMono: number): TransitionResult => {
  const cleared = { ...ctx, pending: null };
  if (cleared.activeDashboardId === null) return toIdle({ ...cleared, attempt: 0 }, nowMono);
  return { state: { name: 'PREPARING', job }, ctx: cleared, effects: [{ type: 'render', dashboardId: cleared.activeDashboardId, force: job.force }] };
};

/** `shutdown` in a state with no operation in progress: `cancelTimer`, `sleep` → `SLEEPING{shutdown}`. */
const shutdownNow = (ctx: CoordinatorContext, withCancel: boolean): TransitionResult => {
  const marked = { ...ctx, shutdownRequested: true };
  const step = withCancel ? cancelTimer(marked) : { ctx: marked, effects: [] };
  return result({ name: 'SLEEPING', after: 'shutdown' }, then(step, (next) => ({ ctx: next, effects: [{ type: 'sleep' }] })));
};

/** `shutdown` while an operation is in progress: it waits for the result. */
const shutdownLater = (state: CoordinatorState, ctx: CoordinatorContext): TransitionResult => ({
  state,
  ctx: { ...ctx, shutdownRequested: true },
  effects: [],
});

const stop = (step: Step): TransitionResult =>
  result({ name: 'STOPPED' }, then(step, (next) => ({ ctx: next, effects: [{ type: 'stopped' }] })));

/**
 * A partial refresh is allowed (ADR-0031 [PROPOSED]) when the job is not forced, the panel shows
 * the last presented frame, and the limits of the policy since the last full refresh are not
 * reached. A restart has no full refresh yet, so its first refresh is full.
 */
const partialAllowed = (ctx: CoordinatorContext, job: Pending, nowMono: number): boolean =>
  ctx.policy.maxPartialsBeforeFull > 0 &&
  !job.force &&
  ctx.lastPresented?.valid === true &&
  ctx.partialsSinceFull < ctx.policy.maxPartialsBeforeFull &&
  ctx.lastFullEndMono !== null &&
  (ctx.policy.fullEveryMs === undefined || nowMono - ctx.lastFullEndMono < ctx.policy.fullEveryMs);

const invalidate = (ctx: CoordinatorContext): CoordinatorContext => ({
  ...ctx,
  lastPresented: ctx.lastPresented ? { ...ctx.lastPresented, valid: false } : null,
});

// --- Transition -------------------------------------------------------------------------

/**
 * `active.updated` with no active dashboard is not a request: there is nothing to render. It
 * clears `pending`; `IDLE` and `WAITING` go to `IDLE` (so no schedule is announced for a job that
 * would be dropped); the other states keep their operation or their timer [PROPOSED, ADR-0018].
 */
const deactivate = (state: CoordinatorState, ctx: CoordinatorContext, input: CoordinatorInput, nowMono: number): TransitionResult => {
  const next = { ...withActive(ctx, input), pending: null };
  if (state.name === 'IDLE' || state.name === 'WAITING') return toIdle(next, nowMono);
  return { state, ctx: next, effects: [] };
};

/**
 * The transition table of ADR-0005. An input that the table does not list for a state is
 * ignored: no state change and no effects.
 */
export const transition: Transition = (state, ctx, input, nowMono) => {
  if (input.type === 'active.updated' && input.activeDashboardId === null && state.name !== 'BOOTING' && state.name !== 'STOPPED') {
    return deactivate(state, ctx, input, nowMono);
  }
  // `timer.fired` counts only for the current timer, and only at or after its time. A fire
  // with no timer is ignored; an early fire sets the same timer again [PROPOSED, ADR-0018].
  if (input.type === 'timer.fired') {
    if (ctx.timer === null) return ignore(state, ctx);
    if (nowMono < ctx.timer.atMono) {
      if (state.name === 'STOPPED') return ignore(state, ctx);
      return { state, ctx, effects: [{ type: 'setTimer', atMono: ctx.timer.atMono }] };
    }
  }

  switch (state.name) {
    case 'BOOTING':
      return booting(state, ctx, input, nowMono);
    case 'IDLE':
      return idle(state, ctx, input, nowMono);
    case 'WAITING':
      return waiting(state, ctx, input, nowMono);
    case 'PREPARING':
      return preparing(state, ctx, input, nowMono);
    case 'PRESENTING':
      return presenting(state, ctx, input, nowMono);
    case 'SLEEPING':
      return sleeping(state, ctx, input, nowMono);
    case 'RECOVERING':
      return recovering(state, ctx, input, nowMono);
    case 'DEGRADED':
      return degraded(state, ctx, input, nowMono);
    case 'STOPPED':
      return ignore(state, ctx);
  }
};

type Handler<S extends CoordinatorState['name']> = (
  state: Extract<CoordinatorState, { name: S }>,
  ctx: CoordinatorContext,
  input: CoordinatorInput,
  nowMono: number,
) => TransitionResult;

const booting: Handler<'BOOTING'> = (state, ctx, input, nowMono) => {
  if (input.type === 'shutdown') return shutdownNow(ctx, false);
  if (input.type !== 'boot') return ignore(state, ctx);
  // Same boot: the cooldown continues. A different boot: the first refresh waits until
  // `uptime ≥ minIntervalMs` (base 0). No last refresh (first start-up): no wait.
  const lastPresentEndMono = input.lastRefresh === null ? null : input.lastRefresh.sameBoot ? input.lastRefresh.endMono : 0;
  const booted = coalesce(
    { ...ctx, activeDashboardId: input.activeDashboardId, activeKeys: new Set(input.activeKeys), lastPresentEndMono },
    { force: false, reason: 'boot' },
    nowMono,
  );
  return toWaiting(booted);
};

const idle: Handler<'IDLE'> = (state, ctx, input, nowMono) => {
  if (input.type === 'shutdown') return shutdownNow(ctx, true);
  if (input.type === 'timer.fired') {
    // With no active dashboard, the maintenance job could not render: set the timer again.
    if (ctx.activeDashboardId === null) return toIdle({ ...ctx, timer: null }, nowMono);
    const next = coalesce({ ...ctx, timer: null }, { force: true, reason: 'maintenance' }, nowMono);
    return toWaiting(next);
  }
  const request = requestOf(ctx, input);
  if (request === null) return ignore(state, ctx);
  const next = coalesce(withActive(ctx, input), request, nowMono);
  return toWaiting(next);
};

const waiting: Handler<'WAITING'> = (state, ctx, input, nowMono) => {
  if (input.type === 'shutdown') return shutdownNow(ctx, true);
  if (input.type === 'timer.fired') {
    const fired = { ...ctx, timer: null };
    if (fired.pending === null) return toIdle(fired, nowMono);
    return startJob(fired, fired.pending, nowMono);
  }
  const request = requestOf(ctx, input);
  if (request === null) return ignore(state, ctx);
  const next = coalesce(withActive(ctx, input), request, nowMono);
  const before = ctx.pending ? due(ctx, ctx.pending) : null;
  if (before === due(next, next.pending)) return { state, ctx: next, effects: [] };
  return toWaiting(next);
};

/** In the states with an operation in progress, a request is coalesced and stays for later. */
const coalesceOnly = (state: CoordinatorState, ctx: CoordinatorContext, input: CoordinatorInput, nowMono: number): TransitionResult | null => {
  const request = requestOf(ctx, input);
  if (request === null) return null;
  return { state, ctx: coalesce(withActive(ctx, input), request, nowMono), effects: [] };
};

const preparing: Handler<'PREPARING'> = (state, ctx, input, nowMono) => {
  if (input.type === 'shutdown') return shutdownLater(state, ctx);
  if (input.type === 'render.done' || input.type === 'render.failed') {
    // `present` did not start, so no `sleep` is necessary for the panel; with a shutdown, the
    // coordinator still sleeps the panel before it stops.
    if (ctx.shutdownRequested) return shutdownNow(ctx, false);
    if (input.type === 'render.failed') return resume(fail(ctx, input.reason), nowMono);
    const { job } = state;
    if (!job.force && ctx.lastPresented?.valid === true && ctx.lastPresented.hash === input.hash) {
      // Same frame: skip. A skip does not use the cooldown.
      return toNext({ ...ctx, attempt: 0 }, nowMono);
    }
    const chosen = input.partial !== undefined && partialAllowed(ctx, job, nowMono) ? input.partial : { hash: input.hash, request: input.request };
    return { state: { name: 'PRESENTING', job, hash: chosen.hash, mode: chosen.request.mode }, ctx, effects: [{ type: 'present', request: chosen.request }] };
  }
  return coalesceOnly(state, ctx, input, nowMono) ?? ignore(state, ctx);
};

const presenting: Handler<'PRESENTING'> = (state, ctx, input, nowMono) => {
  if (input.type === 'shutdown') return shutdownLater(state, ctx);
  if (input.type === 'present.done') {
    return {
      state: { name: 'SLEEPING', after: 'ok' },
      ctx: {
        ...ctx,
        lastPresented: { hash: state.hash, valid: true },
        lastPresentEndMono: nowMono,
        attempt: 0,
        ...(state.mode === 'partial' ? { partialsSinceFull: ctx.partialsSinceFull + 1 } : { partialsSinceFull: 0, lastFullEndMono: nowMono }),
      },
      effects: [
        { type: 'persistLastRefresh', endMono: nowMono },
        { type: 'publish', event: { type: 'refresh.completed', frameHash: state.hash } },
        { type: 'sleep' },
      ],
    };
  }
  if (input.type === 'present.failed') {
    // A failed present also uses the cooldown, and the panel content is unknown.
    const ended = invalidate({ ...ctx, lastPresentEndMono: nowMono });
    const failed = fail(ended, input.reason);
    return {
      state: { name: 'SLEEPING', after: 'failed' },
      ctx: failed.ctx,
      effects: [{ type: 'persistLastRefresh', endMono: nowMono }, ...failed.effects, { type: 'sleep' }],
    };
  }
  return coalesceOnly(state, ctx, input, nowMono) ?? ignore(state, ctx);
};

const sleeping: Handler<'SLEEPING'> = (state, ctx, input, nowMono) => {
  if (input.type === 'shutdown') return shutdownLater(state, ctx);
  if (input.type === 'sleep.done') {
    if (ctx.shutdownRequested) return stop({ ctx, effects: [] });
    if (state.after === 'failed') return resume({ ctx, effects: [] }, nowMono);
    return toNext(ctx, nowMono);
  }
  if (input.type === 'sleep.failed') {
    // It could not even cut PWR: the panel state is unknown.
    const step: Step = { ctx: invalidate(ctx), effects: [{ type: 'publish', event: { type: 'refresh.failed', reason: input.reason } }] };
    if (ctx.shutdownRequested) return stop(step);
    const degraded = toDegraded(step.ctx, nowMono);
    return { ...degraded, effects: [...step.effects, ...degraded.effects] };
  }
  return coalesceOnly(state, ctx, input, nowMono) ?? ignore(state, ctx);
};

const recovering: Handler<'RECOVERING'> = (state, ctx, input, nowMono) => {
  if (input.type === 'shutdown') return shutdownNow(ctx, true);
  if (input.type === 'timer.fired') {
    const fired = { ...ctx, timer: null };
    return startJob(fired, fired.pending ?? { force: true, reason: 'manual', sinceMono: nowMono }, nowMono);
  }
  // A `force` request does not make the backoff shorter.
  return coalesceOnly(state, ctx, input, nowMono) ?? ignore(state, ctx);
};

const degraded: Handler<'DEGRADED'> = (state, ctx, input, nowMono) => {
  if (input.type === 'shutdown') return shutdownNow(ctx, true);
  if (input.type === 'timer.fired') {
    // A maintenance attempt every `maintenanceEveryMs`, also when degraded. `attempt = 0`
    // (ADR-0005), so a failed attempt gets the full backoff chain before `DEGRADED` again.
    const next = coalesce({ ...ctx, timer: null, attempt: 0 }, { force: true, reason: 'maintenance' }, nowMono);
    return toWaiting(next);
  }
  const request = requestOf(ctx, input);
  if (request === null) return ignore(state, ctx);
  const next = coalesce(withActive(ctx, input), request, nowMono);
  if (!request.force) return { state, ctx: next, effects: [] };
  const reset = { ...next, attempt: 0 };
  return toWaiting(reset);
};
