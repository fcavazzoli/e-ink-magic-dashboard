import { hatEPartialRefreshPolicy, hatERefreshPolicy } from '@magicdashboard/display';
import type { DashboardId, PresentRequest, RefreshPolicy, SnapshotKey } from '@magicdashboard/types';
import { describe, expect, it, vi } from 'vitest';

import {
  createCoordinatorContext,
  initialCoordinatorState,
  transition,
  type CoordinatorEffect,
  type CoordinatorInput,
  type CoordinatorState,
} from './transition.js';

// Card 1.22a: the 15 test cases of ADR-0005, with the policy of the HAT E profile, a coalescing
// window of 10 s [PROPOSED] and a fake `nowMono`. No hardware and no real waits: the tests send
// inputs to the pure function and read the effects.

const S = 1_000;
const MIN = 60 * S;
const H = 60 * MIN;
const PRESENT_MS = 20 * S; // a refresh of the HAT (E) takes 12 to 25 s

const d1 = 'd1' as DashboardId;
const k1 = 'k1' as SnapshotKey;
const other = 'other' as SnapshotKey;
const frame: PresentRequest = { mode: 'full', bytes: new Uint8Array([1, 2, 3]) };

type Logged = { at: number; effect: CoordinatorEffect };

/** Freezes the state and the context, so a transition that changes its arguments fails. */
const freeze = <T>(value: T): T => {
  if (value !== null && typeof value === 'object' && !(value instanceof Set) && !(value instanceof Uint8Array)) {
    for (const inner of Object.values(value)) freeze(inner);
    Object.freeze(value);
  }
  return value;
};

/** Holds `(state, ctx, now)` and records each effect with its monotonic time. */
const harness = (now = 0, policy: RefreshPolicy = hatERefreshPolicy) => {
  const h = {
    state: initialCoordinatorState as CoordinatorState,
    ctx: createCoordinatorContext({ policy, coalesceMs: 10 * S }),
    now,
    log: [] as Logged[],
    send(input: CoordinatorInput): CoordinatorEffect[] {
      const result = transition(freeze(h.state), freeze(h.ctx), freeze(input), h.now);
      h.state = result.state;
      h.ctx = result.ctx;
      h.log.push(...result.effects.map((effect) => ({ at: h.now, effect })));
      return result.effects;
    },
    advance(ms: number) {
      h.now += ms;
    },
    /** Advances to the time of the timer and fires it. */
    fireTimer(): CoordinatorEffect[] {
      if (h.ctx.timer === null) throw new Error('no timer');
      h.now = Math.max(h.now, h.ctx.timer.atMono);
      return h.send({ type: 'timer.fired' });
    },
    boot(lastRefresh: { sameBoot: boolean; endMono: number } | null) {
      return h.send({ type: 'boot', activeDashboardId: d1, activeKeys: [k1], lastRefresh });
    },
    /** The times of the effects of one type, from `since`. */
    times(type: CoordinatorEffect['type'], since = 0): number[] {
      return h.log.filter(({ at, effect }) => effect.type === type && at >= since).map(({ at }) => at);
    },
    /**
     * A fake executor: it answers each effect with success (the frame has `hash`) and fires the
     * timers of `WAITING` and `RECOVERING`, until the coordinator rests in another state.
     */
    settle(hash: string, partial?: Extract<CoordinatorInput, { type: 'render.done' }>['partial'], presentMs = PRESENT_MS) {
      for (let step = 0; step < 50; step += 1) {
        const last = h.log.at(-1)?.effect.type;
        if (h.state.name === 'PREPARING') h.send({ type: 'render.done', hash, request: frame, ...(partial === undefined ? {} : { partial }) });
        else if (h.state.name === 'PRESENTING') {
          h.advance(presentMs);
          h.send({ type: 'present.done' });
        } else if (h.state.name === 'SLEEPING' && last !== 'stopped') h.send({ type: 'sleep.done' });
        else if (h.state.name === 'WAITING' || h.state.name === 'RECOVERING') h.fireTimer();
        else return;
      }
      throw new Error('the coordinator did not rest');
    },
  };
  return h;
};

/** A coordinator that presented the frame `h0` and rests in `IDLE`; `now` is the end of that present. */
const presented = () => {
  const h = harness(10 * H);
  h.boot({ sameBoot: true, endMono: 9 * H });
  h.settle('h0');
  expect(h.state.name).toBe('IDLE');
  expect(h.times('present')).toHaveLength(1);
  return h;
};

const dataUpdate: CoordinatorInput = { type: 'snapshot.updated', key: k1 };
const manual: CoordinatorInput = { type: 'refresh.requested', force: true };
const types = (effects: CoordinatorEffect[]) => effects.map((effect) => effect.type);

describe('refresh coordinator transition (ADR-0005)', () => {
  it('1. five requests in 10 s give only one render and only one present', () => {
    const h = presented();
    h.advance(5 * MIN);
    const start = h.now;
    for (let i = 0; i < 5; i += 1) {
      h.send(dataUpdate);
      h.advance(2 * S);
    }
    h.settle('h1');
    expect(h.times('render', start)).toEqual([start + 10 * S]);
    expect(h.times('present', start)).toHaveLength(1);
  });

  it('2. a request 60 s after the end of the previous refresh is presented at 180 s', () => {
    const h = presented();
    const end = h.now;
    h.advance(60 * S);
    expect(h.send(dataUpdate)).toContainEqual({ type: 'setTimer', atMono: end + 180 * S });
    h.settle('h1');
    expect(h.times('present', end + 1)).toEqual([end + 180 * S]);
  });

  it('3. an equal frame is not presented and does not start the cooldown', () => {
    const h = presented();
    h.advance(5 * MIN);
    h.send(dataUpdate);
    h.settle('h0');
    const skippedAt = h.now;
    expect(h.times('present', skippedAt - 10 * S)).toEqual([]);
    expect(h.state.name).toBe('IDLE');

    h.advance(30 * S);
    const request = h.now;
    h.send(dataUpdate);
    h.settle('h1');
    // Only the coalescing window, not 180 s from the skipped frame.
    expect(h.times('present', request)).toEqual([request + 10 * S]);
  });

  it('4. a manual request with an equal frame presents and does not wait for the coalescing window', () => {
    const h = presented();
    h.advance(5 * MIN);
    const request = h.now;
    h.send(manual);
    h.settle('h0');
    expect(h.times('render', request)).toEqual([request]);
    expect(h.times('present', request)).toEqual([request]);
  });

  it('5. present.failed gives sleep; the retry obeys the cooldown and presents an equal frame', () => {
    const h = presented();
    h.advance(5 * MIN);
    h.send(dataUpdate);
    h.fireTimer();
    h.send({ type: 'render.done', hash: 'h1', request: frame });
    h.send(dataUpdate); // a request without force: the retry is not a force job
    h.advance(PRESENT_MS);
    const failedAt = h.now;
    const effects = h.send({ type: 'present.failed', reason: 'BUSY timeout' });
    expect(types(effects)).toContain('sleep');
    expect(effects).toContainEqual({ type: 'publish', event: { type: 'refresh.failed', reason: 'BUSY timeout' } });
    expect(h.state).toEqual({ name: 'SLEEPING', after: 'failed' });

    h.send({ type: 'sleep.done' });
    expect(h.state.name).toBe('RECOVERING');
    h.settle('h0');
    // h0 is the frame that the panel showed before the failure. After a failed present the
    // panel content is unknown, so the retry presents h0 also without force.
    expect(h.times('present', failedAt)).toEqual([failedAt + 180 * S]);
    expect(h.state.name).toBe('IDLE');
  });

  it('6. sleep.failed gives DEGRADED and refresh.failed', () => {
    const h = presented();
    h.advance(5 * MIN);
    h.send(manual);
    h.fireTimer();
    h.send({ type: 'render.done', hash: 'h1', request: frame });
    h.advance(PRESENT_MS);
    h.send({ type: 'present.done' });
    const effects = h.send({ type: 'sleep.failed', reason: 'PWR' });
    expect(h.state.name).toBe('DEGRADED');
    expect(effects).toContainEqual({ type: 'publish', event: { type: 'refresh.failed', reason: 'PWR' } });
  });

  it('7. four consecutive failures give DEGRADED with backoffs of 180, 360 and 720 s; only a manual request leaves it', () => {
    const h = presented();
    h.advance(5 * MIN);
    h.send(manual);
    h.fireTimer();
    const failures: number[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect(h.state.name).toBe('PREPARING');
      failures.push(h.now);
      h.send({ type: 'render.failed', reason: 'render error' });
      if (attempt < 3) {
        expect(h.state.name).toBe('RECOVERING');
        h.fireTimer();
      }
    }
    expect(h.state.name).toBe('DEGRADED');
    expect(failures.slice(1).map((at, i) => at - (failures[i] ?? 0))).toEqual([180 * S, 360 * S, 720 * S]);
    expect(h.times('publish', failures[0])).toHaveLength(4);

    h.advance(MIN);
    expect(h.send(dataUpdate)).toEqual([]);
    expect(h.state.name).toBe('DEGRADED');

    h.send(manual);
    expect(h.state.name).toBe('WAITING');
    h.settle('h1');
    expect(h.state.name).toBe('IDLE');
  });

  it('8. in DEGRADED, the maintenance timer makes an attempt; on success, IDLE', () => {
    const h = presented();
    h.advance(5 * MIN);
    h.send(manual);
    h.fireTimer();
    h.send({ type: 'render.done', hash: 'h1', request: frame });
    h.advance(PRESENT_MS);
    h.send({ type: 'present.done' });
    const end = h.now;
    h.send({ type: 'sleep.failed', reason: 'PWR' });
    expect(h.state.name).toBe('DEGRADED');

    expect(h.ctx.timer).toMatchObject({ atMono: end + 24 * H });
    h.fireTimer();
    expect(h.state.name).toBe('WAITING');
    h.settle('h1');
    expect(h.times('present', end + 1)).toEqual([end + 24 * H]);
    expect(h.state.name).toBe('IDLE');
  });

  it('10. a jump of +2 years of the wall clock does not change any setTimer', () => {
    // The system time of the process jumps by 2 years in the middle of the second run. If
    // `transition` read the wall clock, its timers would change.
    const wallStart = 1_796_428_800_000; // 2026-12-05T00:00:00Z
    const run = (jumpWall: boolean) => {
      vi.useFakeTimers({ now: wallStart });
      try {
        let mono = 30 * S;
        let r = transition(initialCoordinatorState, createCoordinatorContext({ policy: hatERefreshPolicy }), {
          type: 'boot',
          activeDashboardId: d1,
          activeKeys: [k1],
          lastRefresh: { sameBoot: false, endMono: 5 * H },
        }, mono);
        const timers = r.effects.filter((effect) => effect.type === 'setTimer');
        if (jumpWall) vi.setSystemTime(wallStart + 2 * 365 * 24 * H);
        const inputs: [number, CoordinatorInput][] = [
          [150 * S, { type: 'timer.fired' }],
          [0, { type: 'render.done', hash: 'h0', request: frame }],
          [PRESENT_MS, { type: 'present.done' }],
          [0, { type: 'sleep.done' }],
          [MIN, dataUpdate],
        ];
        for (const [advance, input] of inputs) {
          mono += advance;
          r = transition(r.state, r.ctx, input, mono);
          timers.push(...r.effects.filter((effect) => effect.type === 'setTimer'));
        }
        return timers;
      } finally {
        vi.useRealTimers();
      }
    };
    const timers = run(false);
    expect(timers).toEqual([
      { type: 'setTimer', atMono: 180 * S },
      { type: 'setTimer', atMono: 200 * S + 24 * H },
      { type: 'setTimer', atMono: 380 * S },
    ]);
    expect(run(true)).toEqual(timers);
  });

  describe('11. start-up rule', () => {
    it('lastRefresh from a different boot, nowMono 20 s: the first render is at 180 s', () => {
      const h = harness(20 * S);
      h.boot({ sameBoot: false, endMono: 5 * H });
      h.settle('h0');
      expect(h.times('render')).toEqual([180 * S]);
    });

    it('the same boot, endMono 60 s ago: the first render is 120 s later', () => {
      const h = harness(10 * H);
      h.boot({ sameBoot: true, endMono: 10 * H - 60 * S });
      h.settle('h0');
      expect(h.times('render')).toEqual([10 * H + 120 * S]);
    });

    it('no lastRefresh: the first render is 10 s later', () => {
      const h = harness(0);
      h.boot(null);
      h.settle('h0');
      expect(h.times('render')).toEqual([10 * S]);
    });
  });

  it('12. 24 h without a refresh in IDLE gives one force refresh', () => {
    const h = presented();
    const end = h.now;
    h.fireTimer();
    expect(h.now).toBe(end + 24 * H);
    h.settle('h0'); // an equal frame: the maintenance refresh is force, so it presents
    expect(h.times('present', end + 1)).toEqual([end + 24 * H]);
    expect(h.state.name).toBe('IDLE');
    expect(h.ctx.timer).toMatchObject({ atMono: end + 48 * H + PRESENT_MS });
  });

  it('12b. a skipped equal frame after 24 h does not move the maintenance refresh', () => {
    const h = presented();
    const end = h.now;
    h.advance(24 * H - 5 * S);
    h.send(dataUpdate); // replaces the maintenance timer
    h.fireTimer();
    h.send({ type: 'render.done', hash: 'h0', request: frame }); // equal frame: skipped
    expect(h.state.name).toBe('IDLE');
    h.settle('h0');
    h.fireTimer(); // the maintenance timer is already due
    h.settle('h0');
    expect(h.times('present', end + 1)).toEqual([end + 24 * H + 5 * S]);
  });

  describe('13. shutdown', () => {
    it('in PRESENTING: waits for present.done, then sleep, then stopped', () => {
      const h = presented();
      h.advance(5 * MIN);
      h.send(manual);
      h.fireTimer();
      h.send({ type: 'render.done', hash: 'h1', request: frame });
      expect(h.send({ type: 'shutdown' })).toEqual([]);
      expect(h.state.name).toBe('PRESENTING');
      h.advance(PRESENT_MS);
      expect(types(h.send({ type: 'present.done' }))).toEqual(['persistLastRefresh', 'publish', 'sleep']);
      expect(types(h.send({ type: 'sleep.done' }))).toEqual(['stopped']);
      expect(h.state.name).toBe('STOPPED');
      expect(h.send(manual)).toEqual([]);
    });

    it('in IDLE: sleep, then stopped', () => {
      const h = presented();
      expect(types(h.send({ type: 'shutdown' }))).toEqual(['cancelTimer', 'sleep']);
      expect(types(h.send({ type: 'sleep.done' }))).toEqual(['stopped']);
      expect(h.state.name).toBe('STOPPED');
    });
  });

  it('14. snapshot.updated of a key that is not in activeKeys makes no effects', () => {
    const h = presented();
    h.advance(5 * MIN);
    const before = { state: h.state, ctx: h.ctx };
    expect(h.send({ type: 'snapshot.updated', key: other })).toEqual([]);
    expect(h.send({ type: 'snapshot.stale', key: other })).toEqual([]);
    expect({ state: h.state, ctx: h.ctx }).toEqual(before);
  });

  it('15. a request during PRESENTING stays pending and is presented after the cooldown', () => {
    const h = presented();
    h.advance(5 * MIN);
    h.send(manual);
    h.fireTimer();
    h.send({ type: 'render.done', hash: 'h1', request: frame });
    expect(h.send(dataUpdate)).toEqual([]);
    h.advance(PRESENT_MS);
    const end = h.now;
    h.send({ type: 'present.done' });
    h.send({ type: 'sleep.done' });
    expect(h.state.name).toBe('WAITING');
    h.settle('h2');
    expect(h.times('present', end)).toEqual([end + 180 * S]);
  });

  describe('16. a manual request during an operation that ends in DEGRADED is not lost', () => {
    it('sleep.failed after a manual request in PRESENTING: the request is presented after the cooldown', () => {
      const h = presented();
      h.advance(5 * MIN);
      h.send(dataUpdate);
      h.fireTimer();
      h.send({ type: 'render.done', hash: 'h1', request: frame });
      h.send(manual);
      h.advance(PRESENT_MS);
      const end = h.now;
      h.send({ type: 'present.done' });
      h.send({ type: 'sleep.failed', reason: 'PWR' });
      expect(h.state.name).toBe('WAITING');
      h.settle('h1');
      expect(h.times('present', end + 1)).toEqual([end + 180 * S]);
      expect(h.state.name).toBe('IDLE');
    });

    it('the 4th failure after a manual request in PREPARING: the request runs with all its retries', () => {
      const h = presented();
      h.advance(5 * MIN);
      h.send(dataUpdate);
      h.fireTimer();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        h.send({ type: 'render.failed', reason: 'render error' });
        h.fireTimer();
      }
      h.send(manual);
      h.send({ type: 'render.failed', reason: 'render error' });
      expect(h.state.name).toBe('WAITING');
      expect(h.ctx.attempt).toBe(0);
      h.settle('h1');
      expect(h.state.name).toBe('IDLE');
    });
  });

  it('17. a retry that is dropped with no active dashboard does not keep the failure count', () => {
    const h = presented();
    h.advance(5 * MIN);
    h.send(dataUpdate);
    h.fireTimer();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      h.send({ type: 'render.failed', reason: 'render error' });
      if (attempt < 2) h.fireTimer();
    }
    expect(h.state.name).toBe('RECOVERING');
    h.send({ type: 'active.updated', activeDashboardId: null, activeKeys: [] });
    h.fireTimer(); // the retry is dropped
    expect(h.state.name).toBe('IDLE');

    h.advance(MIN);
    h.send({ type: 'active.updated', activeDashboardId: d1, activeKeys: [k1] });
    h.fireTimer();
    const failedAt = h.now;
    h.send({ type: 'render.failed', reason: 'render error' });
    // The first failure of the new dashboard: a retry after 180 s, not DEGRADED.
    expect(h.state.name).toBe('RECOVERING');
    expect(h.ctx.timer).toMatchObject({ atMono: failedAt + 180 * S });
  });

  it('18. no active dashboard: no refresh is announced', () => {
    const h = presented();
    h.advance(5 * MIN);
    const since = h.now;
    const effects = h.send({ type: 'active.updated', activeDashboardId: null, activeKeys: [] });
    expect(h.state.name).toBe('IDLE');
    expect(effects.filter((effect) => effect.type === 'announceSchedule')).toEqual([{ type: 'announceSchedule', atMono: null }]);
    // The maintenance timer also does not announce a job that it cannot render.
    expect(h.fireTimer().filter((effect) => effect.type === 'announceSchedule')).toEqual([{ type: 'announceSchedule', atMono: null }]);
    expect(h.state.name).toBe('IDLE');
    expect(h.times('render', since)).toEqual([]);
  });
});

// --- 9. Property test -----------------------------------------------------------------------

/** A small seeded random generator (mulberry32): the same seed gives the same sequence. */
const random = (seed: number) => {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { next, int: (max: number) => Math.floor(next() * max), pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T };
};

type Outstanding = 'render' | 'present' | 'sleep' | null;

/**
 * Runs one random sequence against a model of the executor and checks the rules of the panel
 * on each step. Returns a message for the first broken rule, or `null`.
 */
const runSequence = (seed: number, steps: number): string | null => {
  const rnd = random(seed);
  let now = rnd.int(10 * H);
  let state: CoordinatorState = initialCoordinatorState;
  let ctx = createCoordinatorContext({ policy: hatERefreshPolicy });
  const lastRefresh = rnd.pick([null, { sameBoot: true, endMono: Math.max(0, now - rnd.int(10 * MIN)) }, { sameBoot: false, endMono: 5 * H }]);
  let lastPresentEnd: number | null = lastRefresh === null ? null : lastRefresh.sameBoot ? lastRefresh.endMono : 0;
  let outstanding: Outstanding = null;
  let executorTimer: number | null = null;
  let sleepNeeded = false;
  let presenting = false;
  let firesAtSameTime = 0;

  const send = (input: CoordinatorInput, spurious = false): string | null => {
    if (input.type !== 'timer.fired') firesAtSameTime = 0;
    const result = transition(state, ctx, input, now);
    if (spurious && result.effects.length > 0) return `seed ${seed}: ${input.type} in ${state.name} made effects`;
    if (state.name === 'STOPPED' && result.effects.length > 0) return `seed ${seed}: effects after STOPPED`;
    state = result.state;
    ctx = result.ctx;
    for (const effect of result.effects) {
      switch (effect.type) {
        case 'present':
          if (presenting) return `seed ${seed}: two present operations in progress`;
          if (sleepNeeded) return `seed ${seed}: present without sleep after the previous present`;
          if (lastPresentEnd !== null && now - lastPresentEnd < hatERefreshPolicy.minIntervalMs)
            return `seed ${seed}: present ${now - lastPresentEnd} ms after the previous present`;
          presenting = true;
          sleepNeeded = true;
          outstanding = 'present';
          break;
        case 'render':
          outstanding = 'render';
          break;
        case 'stopped':
          if (sleepNeeded) return `seed ${seed}: stopped without sleep after a present`;
          break;
        case 'sleep':
          if (presenting) return `seed ${seed}: sleep while present is in progress`;
          sleepNeeded = false;
          outstanding = 'sleep';
          break;
        case 'setTimer':
          executorTimer = effect.atMono;
          break;
        case 'cancelTimer':
          executorTimer = null;
          break;
        default:
          break;
      }
    }
    if ((ctx.timer?.atMono ?? null) !== executorTimer) return `seed ${seed}: ctx.timer and the timer effects do not agree`;
    // INV-008: the transition that ends a present also gives its sleep.
    if (sleepNeeded && !presenting) return `seed ${seed}: ${input.type} ended a present without sleep`;
    return null;
  };

  const requests: CoordinatorInput[] = [
    { type: 'snapshot.updated', key: k1 },
    { type: 'snapshot.stale', key: k1 },
    { type: 'snapshot.updated', key: other },
    { type: 'refresh.requested', force: true },
    { type: 'refresh.requested', force: false },
    { type: 'active.updated', activeDashboardId: d1, activeKeys: [k1] },
    { type: 'active.updated', activeDashboardId: null, activeKeys: [] },
  ];
  const results: Record<Exclude<Outstanding, null>, CoordinatorInput[]> = {
    render: [
      { type: 'render.done', hash: 'h0', request: frame },
      { type: 'render.done', hash: 'h1', request: frame },
      { type: 'render.failed', reason: 'x' },
    ],
    present: [{ type: 'present.done' }, { type: 'present.done' }, { type: 'present.failed', reason: 'x' }],
    sleep: [{ type: 'sleep.done' }, { type: 'sleep.done' }, { type: 'sleep.done' }, { type: 'sleep.failed', reason: 'x' }],
  };

  let error = send({ type: 'boot', activeDashboardId: d1, activeKeys: [k1], lastRefresh });
  for (let i = 0; i < steps && error === null; i += 1) {
    // A due timer fires first, as a real executor does.
    if (executorTimer !== null && executorTimer <= now && rnd.next() < 0.8) {
      firesAtSameTime += 1;
      if (firesAtSameTime > 2) return `seed ${seed}: the timer fires again and again at ${now}`;
      executorTimer = null;
      error = send({ type: 'timer.fired' });
      continue;
    }
    const roll = rnd.next();
    if (roll < 0.25) {
      now += rnd.next() < 0.1 ? rnd.int(30 * H) : rnd.int(400 * S);
      firesAtSameTime = 0;
    } else if (roll < 0.5) {
      error = send(rnd.pick(requests));
    } else if (roll < 0.8 && outstanding !== null) {
      const kind = outstanding;
      if (kind === 'present') {
        now += rnd.int(30 * S);
        firesAtSameTime = 0;
      }
      outstanding = null;
      if (kind === 'present') {
        presenting = false;
        lastPresentEnd = now;
      }
      error = send(rnd.pick(results[kind]));
    } else if (roll < 0.9) {
      // A result that no effect asked for: it must change nothing.
      const kinds = (['render', 'present', 'sleep'] as const).filter((kind) => kind !== outstanding);
      error = send(rnd.pick(results[rnd.pick(kinds)]), true);
    } else if (roll < 0.95) {
      // A fire with no timer, or before its time (it only sets the same timer again).
      if (executorTimer === null || executorTimer > now) error = send({ type: 'timer.fired' });
    } else if (roll < 0.97) {
      error = send({ type: 'shutdown' });
    }
  }
  return error;
};

describe('9. property test', () => {
  it('never two present operations in progress, a sleep after each present and 180 s between presents, for any input sequence', () => {
    const errors: string[] = [];
    for (let seed = 1; seed <= 500; seed += 1) {
      const error = runSequence(seed, 400);
      if (error !== null) errors.push(error);
    }
    expect(errors).toEqual([]);
  });
});

describe('partial refresh (ADR-0031 [PROPOSED])', () => {
  const window: Extract<PresentRequest, { mode: 'partial' }> = { mode: 'partial', region: { x: 0, y: 0, w: 4, h: 1 }, bytes: new Uint8Array(2), fast: false };
  const partialOf = (hash: string) => ({ hash, request: window });
  /** The modes of the presents, in order. */
  const modes = (h: ReturnType<typeof harness>) =>
    h.log.flatMap(({ effect }) => (effect.type === 'present' ? [effect.request.mode] : []));

  /** A coordinator with the partial policy that made its first (full) refresh and rests in `IDLE`. */
  const booted = () => {
    const h = harness(10 * H, hatEPartialRefreshPolicy);
    h.boot(null);
    h.settle('f0', partialOf('p0'));
    expect(modes(h)).toEqual(['full']);
    return h;
  };

  it('the first refresh after a start is full, then data changes are partial', () => {
    const h = booted();
    h.advance(2 * MIN);
    h.send(dataUpdate);
    h.settle('f1', partialOf('p1'));
    expect(modes(h)).toEqual(['full', 'partial']);
  });

  it('a manual refresh is always full', () => {
    const h = booted();
    h.advance(2 * MIN);
    h.send(manual);
    h.settle('f1', partialOf('p1'));
    expect(modes(h)).toEqual(['full', 'full']);
  });

  it('after maxPartialsBeforeFull partials, the next refresh is full', () => {
    const h = booted();
    const max = hatEPartialRefreshPolicy.maxPartialsBeforeFull;
    for (let i = 1; i <= max + 1; i += 1) {
      h.advance(MIN);
      h.send(dataUpdate);
      h.settle(`f${i}`, partialOf(`p${i}`));
    }
    expect(modes(h)).toEqual(['full', ...Array<string>(max).fill('partial'), 'full']);
  });

  it('a refresh one hour after the last full refresh is full, also with only partials before', () => {
    const h = booted();
    h.advance(2 * MIN);
    h.send(dataUpdate);
    h.settle('f1', partialOf('p1'));
    h.advance(H);
    h.send(dataUpdate);
    h.settle('f2', partialOf('p2'));
    expect(modes(h)).toEqual(['full', 'partial', 'full']);
  });

  it('a failed partial makes the next refresh full', () => {
    const h = booted();
    h.advance(2 * MIN);
    h.send(dataUpdate);
    h.fireTimer();
    h.send({ type: 'render.done', hash: 'f1', request: frame, partial: partialOf('p1') });
    expect(h.state).toMatchObject({ name: 'PRESENTING', mode: 'partial' });
    h.advance(PRESENT_MS);
    h.send({ type: 'present.failed', reason: 'present_failed' });
    h.send({ type: 'sleep.done' });
    h.settle('f2', partialOf('p2'));
    expect(modes(h)).toEqual(['full', 'partial', 'full']);
  });

  it('the frame after a partial is compared with what the panel shows (the hash of the partial)', () => {
    const h = booted();
    h.advance(2 * MIN);
    h.send(dataUpdate);
    h.settle('f1', partialOf('p1'));
    h.advance(2 * MIN);
    h.send(dataUpdate);
    h.settle('p1', partialOf('p1'));
    expect(modes(h)).toEqual(['full', 'partial']);
  });

  it('a clock step of 2 min gets one refresh in each step, with a present of 30 s', () => {
    const h = booted();
    const start = h.now + 2 * MIN - (h.now % (2 * MIN));
    h.now = start;
    for (let step = 0; step < 10; step += 1) {
      h.now = start + step * 2 * MIN;
      h.send(dataUpdate);
      h.settle(`s${step}`, partialOf(`q${step}`), 30 * S);
    }
    const presents = h.times('present', start);
    expect(presents).toHaveLength(10);
    // Each present starts 10 s (the coalescing window) after its step.
    expect(presents.map((at) => at - start)).toEqual(Array.from({ length: 10 }, (_, step) => step * 2 * MIN + 10 * S));
  });
});
