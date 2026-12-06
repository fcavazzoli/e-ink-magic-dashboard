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
