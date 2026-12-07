import type { Dashboard } from '@magicdashboard/types';

// The response bodies of the API routes that the shell reads (card 1.25, ADR-0018 rows "API
// routes, limits and auth" and "Read routes of the API").

export type DashboardsResponse = {
  readonly dashboards: readonly Dashboard[];
  readonly activeDashboardId: string | null;
  readonly order: readonly string[];
};

export type DisplayStateResponse = {
  readonly state: string;
  readonly activeDashboardId: string | null;
  readonly nextRefreshAt: string | null;
  readonly schedule: { readonly warnings: readonly unknown[] };
};

/** The status of one area of `GET /api/health` (card 2.14). */
export type AreaStatus = 'ok' | 'degraded' | 'down' | 'starting' | 'stopping';

/** A duration metric: the runs, the failures, and the durations of the successful runs (ms). */
export type DurationMetric = {
  readonly count: number;
  readonly failures: number;
  readonly lastMs: number | null;
  readonly maxMs: number | null;
  readonly meanMs: number | null;
};

/** `GET /api/health` (card 2.14) [PROPOSED, ADR-0018, row "Health and metrics"]. */
export type HealthResponse = {
  readonly status: 'starting' | 'ok' | 'stopping';
  readonly areas: {
    readonly server: { readonly status: AreaStatus; readonly uptimeMs: number };
    readonly network: { readonly status: AreaStatus; readonly online: boolean };
    readonly providers: { readonly status: AreaStatus; readonly slots: number; readonly ok: number; readonly stale: number; readonly error: number; readonly loading: number };
    readonly display: { readonly status: AreaStatus; readonly state: string; readonly lastRefresh: { readonly ok: boolean; readonly ageMs: number; readonly reason: string | null } | null };
  };
  readonly slots: readonly {
    readonly key: string;
    readonly providerId: string;
    readonly capabilityId: string;
    readonly status: 'loading' | 'ok' | 'stale' | 'error';
    readonly lastUpdateAt: string | null;
    readonly lastAttemptAt: string | null;
    readonly errorCode: string | null;
  }[];
  readonly metrics: {
    readonly render: DurationMetric;
    readonly refresh: DurationMetric;
    readonly displayFailures: { readonly busy: number; readonly spi: number; readonly other: number; readonly sleep: number };
  };
};
