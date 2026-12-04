# ADR-0005 — Refresh coordinator, event bus and commands

- **Status:** Accepted (tano, 2026-12-04). Proposed: coalescing window, retries and backoff
- **Revised:** 2026-12-04, full specification of the state machine (design review). The polling intervals are still pending (RFP §18.13)
- **Date:** 2026-12-04
- **Related:** RFP §2.2, §9.3, §9.4; INV-007, INV-008, INV-011, INV-015, INV-017; [pattern review](../design-patterns.md) C6, C7, C10; [ADR-0012](0012-display-profile.md), [ADR-0017](0017-prepare-partial-refresh.md)

## Context

The HAT (E) needs 12 to 25 s for each refresh. The value is different in different documents (we measure it in Phase 0, [ADR-0009](0009-e6-format-hat-e.md)). The manufacturer requires ≥180 s between refreshes and a sleep after each refresh. It also requires at least one refresh every 24 h. The panel has no **officially supported** partial refresh. A window command (0x83) exists, but nobody tested it on this panel ([ADR-0017](0017-prepare-partial-refresh.md)). Many things want to change the screen: new data, the editor, buttons (if they exist) and timers.

## Decision

### Event bus (Observer, C6)

- `apps/server` has an in-memory bus. Its type is the `DomainEvent` union from `@magicdashboard/types` ([architecture §5](../architecture.md#5-core-contracts)).
- Modules publish facts and do not know each other. The scheduler does not know that a coordinator exists. The SSE endpoint of the editor is one more subscriber.
- Implementation: Node `EventEmitter` with a typed wrapper, without libraries. The wrapper:
  - delivers each event on the **next tick**, in FIFO order, never in a reentrant way;
  - isolates errors for each subscriber (also asynchronous errors): a subscriber that fails does not stop the other subscribers or the publisher.
- **SSE to the editor:** only event types and ids, never data. If the socket cannot keep the speed, the bus discards intermediate events. On reconnection, it sends the current state.

### Commands (Command, C7)

- Each device action is a `Command` (union in [architecture §5](../architecture.md#5-core-contracts)). This includes the deletion of a connection (`connection.delete`), which is also destructive (INV-017).
- Buttons (if they exist), the API and system tasks **emit** commands to a command dispatcher. They never call the logic directly. Each action has only one implementation (its **handler**).
- The **internal timers of the coordinator** (coalescing, cooldown, backoff, maintenance) do not emit commands. They are part of its state machine, and the transition function sees them as the `timer.fired` input. If they went through the command dispatcher, they would add audit records for something that nobody requested. They would also add one more path to refresh the panel.
- `display.refresh` has a handler: it publishes `refresh.requested { force: true }`. The coordinator listens to this event. `command.issued` is only for audit.
- The command dispatcher requires `confirmed: true` for destructive commands (INV-017). It **runs the handler** and then publishes `command.issued` (redacted, without `psk`) for audit. The bus is not used to run commands.
- In the MVP, the command dispatcher is a function with a `type → handler` map. The persisted audit (`AuditEvent`) arrives with the buttons and the destructive commands.
- The button → command mapping is configuration ([ADR-0008](0008-buttons-and-reset.md)).

### Coordinator (limited Mediator)

- There is one `RefreshCoordinator`, which the server composition root creates (no Singleton). It is the only module that has the display **adapter** (`DisplayDevice`, [ADR-0012](0012-display-profile.md)) (INV-015). Other modules (preview, editor) can read the pure parts of the profile.
- Its responsibility is limited: it **decides when** to refresh. The renderer decides what to draw. The `DisplayProfile` decides how to present it.
- It listens to `snapshot.updated` and `snapshot.stale` (only for keys of the active dashboard), `dashboard.changed` and `dashboard.deleted` (if it is the active dashboard), `dashboard.activated` and `refresh.requested`. The executor converts the dashboard events into `active.updated` (with the new keys). `transition` filters the snapshots with `ctx.activeKeys`.
- It does not change the dashboard. The handler of `dashboard.next`/`prev`/`activate` does that: it persists the active dashboard and publishes `dashboard.activated`.
- **It renders at the time of the refresh**, with the snapshots of that time. The coalescing window (below) also gives time to the in-flight requests of a dashboard that was just activated.

### State machine (light State, C10)

A pure function in `packages/core`. The coordinator runs the effects with a `switch`, without a generic interpreter. Each result comes back as a new input (`render.done`, `present.failed`…). We test it without hardware and without waits, with a fake `nowMono`. This block compiles with `tsc --strict` together with [architecture §5](../architecture.md#5-core-contracts) (verified 2026-12-04).

```ts
// packages/core — refresh coordinator: pure function (ADR-0005)
import type { DashboardId, DomainEvent, PresentRequest, RefreshPolicy, SnapshotKey } from './types';

export type RefreshReason = 'data' | 'dashboard' | 'manual' | 'maintenance' | 'boot';
export type Pending = { force: boolean; reason: RefreshReason; sinceMono: number };

export type CoordinatorState =
  | { name: 'BOOTING' }                                // before the `boot` input
  | { name: 'IDLE' }
  | { name: 'WAITING' }                                // a request is pending; waits for coalescing and cooldown
  | { name: 'PREPARING'; job: Pending }                // render + toPalette + encode (the executor does it)
  | { name: 'PRESENTING'; job: Pending; hash: string } // adapter.present()
  | { name: 'SLEEPING'; after: 'ok' | 'failed' | 'shutdown' }
  | { name: 'RECOVERING' }                             // backoff wait
  | { name: 'DEGRADED' }
  | { name: 'STOPPED' };

export type CoordinatorContext = {
  policy: RefreshPolicy;
  coalesceMs: number;                                 // 10 000 [PROPOSED]
  backoffMs: readonly number[];                       // [180_000, 360_000, 720_000] [PROPOSED]
  activeDashboardId: DashboardId | null;
  activeKeys: ReadonlySet<SnapshotKey>;
  pending: Pending | null;                            // coalesced requests that did not start yet
  lastPresentEndMono: number | null;                  // end of the last present() (ok or failed): base of the cooldown
  lastPresented: { hash: string; valid: boolean } | null;
  attempt: number;                                    // consecutive failures (render or present)
  timer: { atMono: number; purpose: 'due' | 'backoff' | 'maintenance' } | null; // only one timer
  shutdownRequested: boolean;
};

export type CoordinatorInput =
  | { type: 'boot'; activeDashboardId: DashboardId | null; activeKeys: readonly SnapshotKey[];
      lastRefresh: { sameBoot: boolean; endMono: number } | null }
  | { type: 'active.updated'; activeDashboardId: DashboardId | null; activeKeys: readonly SnapshotKey[] } // after dashboard.activated/changed/deleted of the active dashboard
  | Extract<DomainEvent, { type: 'snapshot.updated' | 'snapshot.stale' | 'refresh.requested' }>
  | { type: 'timer.fired' }
  | { type: 'render.done'; hash: string; request: PresentRequest }  // hash of the final frame (after toPalette)
  | { type: 'render.failed'; reason: string }
  | { type: 'present.done' }
  | { type: 'present.failed'; reason: string }                       // includes the BUSY timeout
  | { type: 'sleep.done' }
  | { type: 'sleep.failed'; reason: string }                         // it could not even cut PWR
  | { type: 'shutdown' };

export type CoordinatorEffect =
  | { type: 'render'; dashboardId: DashboardId }       // with the snapshots of that time
  | { type: 'present'; request: PresentRequest }
  | { type: 'sleep' }
  | { type: 'setTimer'; atMono: number }               // replaces the previous timer
  | { type: 'cancelTimer' }
  | { type: 'announceSchedule'; atMono: number | null }// the executor publishes refresh.scheduled with wall-clock time (or null)
  | { type: 'publish'; event: Extract<DomainEvent, { type: 'refresh.completed' | 'refresh.failed' }> }
  | { type: 'persistLastRefresh'; endMono: number }    // together with clock.bootId()
  | { type: 'stopped' };                               // the executor calls adapter.dispose()

export type Transition = (
  state: CoordinatorState,
  ctx: CoordinatorContext,
  input: CoordinatorInput,
  nowMono: number,
) => { state: CoordinatorState; ctx: CoordinatorContext; effects: CoordinatorEffect[] };
```

We reduce the nine states of RFP §9.3. `RENDERING` joins `PREPARING`. `TRANSFERRING` + `WAITING_BUSY` join `PRESENTING`, because `adapter.present()` is one asynchronous operation that transfers and waits for BUSY with a timeout. The coordinator cannot tell them apart. `ERROR` is not a state: each failure of `present()` goes through `SLEEPING` (mandatory sleep) and then to `RECOVERING` or `DEGRADED`. We add `BOOTING`, `WAITING` (coalescing and cooldown) and `STOPPED`.

### Who does what

- **`transition`** (pure, in `core`): decides. It does not know frames, wall-clock time, uptime or `snapshotKey`.
- **The executor** (in `apps/server`, which can import `display` and `capabilities`) runs the effects and sends their results back as inputs:
  - before all other steps, it calls `adapter.initialize()` (this only opens ports). Then it sends `boot` with the last persisted refresh and the keys of the active dashboard;
  - it translates `dashboard.activated`, and `dashboard.changed`/`dashboard.deleted` of the active dashboard, into `active.updated` with the new keys (calculated with `snapshotKey`);
  - `render`: it makes the `SlotState` values with the snapshots of that time, renders, applies `toPalette`, calculates the **hash** (sha256 of the bytes of the final frame) and `encode`. Then it sends `render.done { hash, request }`. It keeps the final frame for a future `diffBounds` ([ADR-0017](0017-prepare-partial-refresh.md));
  - `announceSchedule { atMono }`: it publishes `refresh.scheduled` with `at` in wall-clock time (`clock.wallNow() + (atMono − now)`). It uses `null` if the clock is unsynced or if `atMono` is `null`;
  - `persistLastRefresh { endMono }`: it saves `{ bootId, endMono }`. `monotonicNow()` counts from the system boot, thus `endMono` is also the uptime;
  - `stopped`: it calls `adapter.dispose()`.

### Definitions

- **Request:** `refresh.requested`; `active.updated`; `snapshot.updated`/`snapshot.stale` of a key that is in `ctx.activeKeys` (the coordinator ignores the other keys); the maintenance timer. A request has `force` (`refresh.requested` and maintenance: `true`; all others: `false`) and `reason`.
- **Coalesce** a request: if there is no `pending`, `pending = { force, reason, sinceMono: now }`. If there is a `pending`, `pending.force ||= force`, and `sinceMono` stays the same.
- **`due(ctx)`** = `max(pending.sinceMono + (pending.force ? 0 : coalesceMs), lastPresentEndMono + minIntervalMs)` (without `lastPresentEndMono`, only the first term).
- **Go to `WAITING`:** `setTimer(due, 'due')` + `announceSchedule(due)`.
- **Go to `IDLE`:** if the policy has `maintenanceEveryMs`, `setTimer(base + maintenanceEveryMs, 'maintenance')` with `base = lastPresentEndMono ?? now`. If not, `cancelTimer`. Always `announceSchedule(null)`.
- **Failure** (`render.failed`, `present.failed`): `attempt += 1`, and the coordinator publishes `refresh.failed`. With `attempt ≤ backoffMs.length` (3), it retries after `backoffMs[attempt − 1]` (180, 360, 720 s): **1 attempt + 3 retries**. The 4th consecutive failure goes to `DEGRADED`.
- **Resume** after a failure: `RECOVERING` with `setTimer(max(now + backoff, lastPresentEndMono + minIntervalMs), 'backoff')`, or `DEGRADED` if no retries are left.

### Transition table

An empty cell means **ignore** (no state change and no effects). "Coalesce" does not change the state, unless the cell tells otherwise.

| State | Request | `timer.fired` | Result of an effect | `shutdown` |
|---|---|---|---|---|
| `BOOTING` | — | — | `boot`: sets the active dashboard and keys. `lastRefresh` from the same boot → `lastPresentEndMono = endMono`; from a different boot → `lastPresentEndMono = 0` (the first refresh waits for `uptime ≥ minIntervalMs`); no `lastRefresh` (first start-up) → no wait. Coalesces a request with `reason: 'boot'`, `force: false` → `WAITING` | `sleep` → `SLEEPING{shutdown}` |
| `IDLE` | Coalesce → `WAITING` | (maintenance) `force` request → `WAITING` | — | `cancelTimer`, `sleep` → `SLEEPING{shutdown}` |
| `WAITING` | Coalesce; if `due` changed, `setTimer` and `announceSchedule` | No active dashboard → `pending = null`, `IDLE`. If not, `job = pending`, `pending = null`, effect `render` → `PREPARING` | — | `cancelTimer`, `sleep` → `SLEEPING{shutdown}` |
| `PREPARING` | Coalesce (it stays for later) | — | `render.done`: if `!job.force`, `lastPresented.valid` and `hash === lastPresented.hash` → skip: `attempt = 0`, and `WAITING` if there is a `pending`, if not `IDLE` (**does not use the cooldown**). If not → effect `present` → `PRESENTING`. `render.failed`: failure (there was no `present`, so no `sleep` is necessary) → resume | `shutdownRequested = true`; when the result arrives, `sleep` → `SLEEPING{shutdown}` |
| `PRESENTING` | Coalesce | — | `present.done`: `lastPresented = { hash, valid: true }`, `lastPresentEndMono = now`, `persistLastRefresh`, publishes `refresh.completed`, `attempt = 0`, `sleep` → `SLEEPING{ok}`. `present.failed`: `lastPresented.valid = false`, `lastPresentEndMono = now` (**uses the cooldown**), `persistLastRefresh`, failure, `sleep` → `SLEEPING{failed}` | `shutdownRequested = true` (waits for the result; `present` has a BUSY timeout) |
| `SLEEPING` | Coalesce | — | `sleep.done`: with `shutdownRequested` → `stopped` → `STOPPED`; `{ok}` → `WAITING` if there is a `pending`, if not `IDLE`; `{failed}` → resume. `sleep.failed` (it could not even cut PWR): publishes `refresh.failed`, `lastPresented.valid = false`; with `shutdownRequested` → `STOPPED`, if not → `DEGRADED` | `shutdownRequested = true` |
| `RECOVERING` | Coalesce; a `force` request does not make the backoff shorter | `job = pending ?? { force: true, reason: 'manual', sinceMono: now }`, `pending = null`, `render` → `PREPARING` | — | `cancelTimer`, `sleep` → `SLEEPING{shutdown}` |
| `DEGRADED` | `force` → `attempt = 0`, coalesce → `WAITING`. Without `force` → coalesce and stay | (maintenance) `attempt = 0`, `force` request → `WAITING`: one attempt every 24 h, also when degraded | — | `cancelTimer`, `sleep` → `SLEEPING{shutdown}` |
| `STOPPED` | — | — | — | — |

When the coordinator goes into `DEGRADED`, it sets the maintenance timer as in `IDLE`. `sleep()` is valid also if nothing was presented before: the adapter only makes sure that the panel is asleep and PWR is cut ([ADR-0012](0012-display-profile.md)).

### Refresh rules

- **Coalescing [PROPOSED]:** a window of 10 s from the first request (`coalesceMs`). It also gives time to the in-flight requests of a dashboard that was just activated, and to the start-up data. A `force` request does not wait for the window, only for the cooldown.
- **Cooldown:** `refreshPolicy.minIntervalMs` (180 s on HAT E, 0 on file/LCD), counted from the **end** of `present()`, successful or failed. You can configure it only to a higher value.
- **Same frame:** the coordinator compares the hash of the final frame (after `toPalette`) with the hash of the last valid presented frame. A skip does not use the cooldown. The coordinator does not skip `force` requests (manual, maintenance).
- **Retries [PROPOSED]:** 1 attempt + 3 retries with a backoff of 180, 360 and 720 s. The 4th consecutive failure → `DEGRADED`. The coordinator leaves `DEGRADED` with a manual request, or with a successful maintenance attempt (every 24 h).
- **Mandatory sleep:** each path that went through `present()` ends in `SLEEPING` (INV-008). `adapter.sleep()` always cuts PWR, also when the sleep command fails. It rejects only if it also could not cut PWR ([ADR-0012](0012-display-profile.md), [ADR-0009](0009-e6-format-hat-e.md)).
- **Maintenance:** if `maintenanceEveryMs` (24 h on HAT E) passes after the last `present()`, the coordinator requests a `force` refresh.
- **Time:** all logic uses `nowMono` = `clock.monotonicNow()`, which counts from the system boot. A jump of the wall clock does not make any time shorter. Wall-clock time appears only in the executor (`announceSchedule`).
- **Start-up rule:** if the last persisted refresh is from the same boot (process restart), the cooldown continues from its `endMono`. If it is from a different boot, the first refresh waits until `monotonicNow() ≥ minIntervalMs`. A restart loop does not refresh the panel more than one time every 180 s.
- **Shutdown (SIGTERM):** see the `shutdown` column. It always ends with the panel asleep, PWR cut and the state `STOPPED`.
- The `Clock` is injected, so tests run without real waits.
- **Development mode:** the composition root can use `fileProfile` with a stricter `refreshPolicy` (180 s) to simulate the panel. This is the only exception to the rule that does not mix parts of different profiles ([ADR-0012](0012-display-profile.md)). Only an explicit flag activates it. The `transition` tests always use the real policy of the HAT E profile.

### Test cases (criteria for the coordinator card)

With the HAT E policy, `coalesceMs` of 10 s and a fake `nowMono`:

1. 5 requests in 10 s → only one `render` and only one `present`.
2. A request 60 s after the end of the previous refresh is presented at 180 s.
3. A frame equal to the last frame does not call `present` and does not start the cooldown: a request with new data 30 s later is presented without a wait of 180 s from the skipped frame.
4. A manual (`force`) request with an equal frame presents, and does not wait for the coalescing window.
5. `present.failed` → effect `sleep`. The retry obeys the cooldown and presents, also if the frame is equal.
6. `sleep.failed` → `DEGRADED` and `refresh.failed`.
7. Four consecutive failures → `DEGRADED`, with backoffs of 180, 360 and 720 s between them. A manual request leaves `DEGRADED`; a request without `force` does not.
8. In `DEGRADED`, the maintenance timer makes an attempt. If it is successful, `IDLE`.
9. There are never two `present` operations in progress, for all input sequences (property test).
10. A jump of +2 years of the wall clock does not change any `setTimer` (the wall clock does not go into `transition`).
11. `boot` with `lastRefresh` from a different boot and a `nowMono` of 20 s → the first `render` is at 180 s. With the same boot and an `endMono` 60 s ago → at 120 s. Without `lastRefresh` → at 10 s.
12. 24 h without a refresh in `IDLE` → one `force` refresh.
13. `shutdown` in `PRESENTING` → waits for `present.done`, emits `sleep` and, on `sleep.done`, `stopped` → `STOPPED`. `shutdown` in `IDLE` → `sleep` → `STOPPED`.
14. `snapshot.updated` of a key that is not in `activeKeys` makes no effects.
15. A request during `PRESENTING` stays pending, and is presented after the cooldown.

## Consequences

- A dashboard change (from the editor, the API or a button) can need up to 10 s + 180 s + the refresh time before it shows on the e-paper. The editor shows "refresh scheduled for HH:MM" from the coordinator state (through SSE).
- To add a new trigger (a webhook, a sensor), emit existing commands. This does not change the coordinator.

## Open questions

- Final intervals for each dashboard (RFP §18.13).
- Does a dashboard change wait for the full cooldown? Proposal: yes; the manufacturer decides.
- Partial refresh: see [ADR-0017](0017-prepare-partial-refresh.md). Today `transition` always requests `mode: 'full'`.
