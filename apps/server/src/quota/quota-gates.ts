import type { ProviderQuota } from '@magicdashboard/sdk/manifest';
import type { QuotaDecision, QuotaGate } from '@magicdashboard/sdk/provider';
import type { Clock, ConnectionId, ProviderId } from '@magicdashboard/types';

import type { Logger } from '../logger/logger.js';
import type { QuotaCount, QuotaCounterRepository } from '../store/repositories.js';

/** The window of a `perMinute` quota. */
const MINUTE_MS = 60_000;

/**
 * The longest block of a gate after a 429: a `Retry-After` comes from the service, so a value of
 * one year must not stop the provider until a restart [PROPOSED, ADR-0018].
 */
export const QUOTA_MAX_BLOCK_MS = 24 * 60 * 60 * 1000;

/** The months since year 0 of a `YYYY-MM` text, to compare two months. */
const monthIndex = (month: string): number => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;

/** The UTC month of a wall-clock time, `YYYY-MM`. */
export const utcMonthOf = (time: Date): string => time.toISOString().slice(0, 7);

/** The ms from `time` to the start of the next UTC month. */
const untilNextUtcMonth = (time: Date): number => Date.UTC(time.getUTCFullYear(), time.getUTCMonth() + 1, 1) - time.getTime();

/** The group of a `(provider, connection)`: the key of its gate and of its saved counter. */
export const quotaGroupOf = (providerId: ProviderId, connectionId: ConnectionId | undefined): string => JSON.stringify([providerId, connectionId ?? null]);

export type QuotaGatesOptions = {
  clock: Pick<Clock, 'monotonicNow' | 'wallNow' | 'isWallTimeSynced'>;
  counters: QuotaCounterRepository;
  logger: Logger;
};

export type QuotaGates = {
  /**
   * The gate of one `(provider, connection)`. The keys of the same group share one gate: its
   * minute window, its monthly counter and the wait of a 429.
   */
  gateFor(providerId: ProviderId, connectionId: ConnectionId | undefined, quota: ProviderQuota): QuotaGate;
};

/**
 * The quota gates of the server (card 2.7, ADR-0011 decision 4) [PROPOSED, ADR-0018]:
 * - `perMinute`: at most `perMinute` units in each 60 s of monotonic time, in memory only (the
 *   SD card gets no write for it; a restart takes more than the gap between two requests);
 * - `perMonth`: at most `perMonth` units in each UTC calendar month of the wall clock, counted in
 *   `quota-counters.json`. The unit is written before the request starts, so a restart never
 *   forgets a request. With an unsynced clock the month is not known: the gate refuses. A saved
 *   month one month later than the clock (the clock went back over the start of a month) keeps
 *   its count. A saved month more than one month later comes from a wrong clock (a bad time
 *   source): the count starts again in the month of the clock, with a warning, so one wrong
 *   jump cannot stop the provider for months. If the write fails, the gate refuses: no request
 *   without a saved unit;
 * - `blockFor`: after a 429 with `Retry-After`, the gate refuses until the wait ends (at most
 *   `QUOTA_MAX_BLOCK_MS`).
 * A refusal gives the wait until the next unit, if it is known.
 */
export function createQuotaGates(options: QuotaGatesOptions): QuotaGates {
  const { clock, counters, logger } = options;
  const gates = new Map<string, QuotaGate>();

  const makeGate = (group: string, quota: ProviderQuota): QuotaGate => {
    /** The monotonic times of the units of the last minute. */
    let minute: number[] = [];
    let blockedUntil = Number.NEGATIVE_INFINITY;

    const refuse = (retryAfterMs: number | undefined): QuotaDecision => ({ ok: false, retryAfterMs });

    const takeMonthly = async (perMonth: number): Promise<QuotaDecision> => {
      if (!clock.isWallTimeSynced()) return refuse(undefined);
      const now = clock.wallNow();
      const month = utcMonthOf(now);
      let saved: QuotaCount | undefined;
      try {
        saved = await counters.change(group, (current) => {
          const ahead = current === undefined ? 0 : monthIndex(current.month) - monthIndex(month);
          if (ahead > 1) logger.warn({ group, saved: current?.month, month }, 'quota: the saved month is more than one month after the clock; the count starts again');
          // The same month, or one month later (the clock went back): keep the count.
          const same = current !== undefined && ahead >= 0 && ahead <= 1;
          const used = same ? current.used : 0;
          if (used >= perMonth) return undefined;
          return { month: same ? current.month : month, used: used + 1 };
        });
      } catch (error) {
        logger.error({ err: error, group }, 'quota: the monthly counter was not saved; the request does not start');
        return refuse(undefined);
      }
      if (saved !== undefined) return { ok: true };
      const current = counters.get(group);
      return refuse(current !== undefined && monthIndex(current.month) > monthIndex(month) ? undefined : untilNextUtcMonth(now));
    };

    return {
      async take() {
        const now = clock.monotonicNow();
        if (now < blockedUntil) return refuse(blockedUntil - now);
        if (quota.perMinute !== undefined) {
          minute = minute.filter((time) => time > now - MINUTE_MS);
          const oldest = minute[0];
          if (minute.length >= quota.perMinute && oldest !== undefined) return refuse(oldest + MINUTE_MS - now);
        }
        // The minute unit is taken before the wait for the monthly write, so two requests at the
        // same time cannot both see the last unit of the minute.
        const unit = now;
        if (quota.perMinute !== undefined) minute.push(unit);
        if (quota.perMonth === undefined) return { ok: true };
        const decision = await takeMonthly(quota.perMonth);
        if (!decision.ok) {
          const index = minute.indexOf(unit);
          if (index !== -1) minute.splice(index, 1);
        }
        return decision;
      },
      blockFor(ms) {
        if (!(Number.isFinite(ms) && ms > 0)) return;
        blockedUntil = Math.max(blockedUntil, clock.monotonicNow() + Math.min(ms, QUOTA_MAX_BLOCK_MS));
      },
    };
  };

  return {
    gateFor(providerId, connectionId, quota) {
      const group = quotaGroupOf(providerId, connectionId);
      let gate = gates.get(group);
      if (gate === undefined) {
        gate = makeGate(group, quota);
        gates.set(group, gate);
      }
      return gate;
    },
  };
}
