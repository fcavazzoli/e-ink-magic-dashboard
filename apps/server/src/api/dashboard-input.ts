import { validateDashboardWrite, type DashboardIssue } from '@magicdashboard/core';
import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import { dashboardSchema, dashboardWriteSchema, type Dashboard, type DashboardId } from '@magicdashboard/types';
import { z } from 'zod';

/** One rejected field of a body. `path` names the field; the value never goes back. */
export type FieldIssue = { readonly path: readonly (string | number)[]; readonly code: string; readonly message: string };

export type DashboardBuild = { readonly ok: true; readonly dashboard: Dashboard } | { readonly ok: false; readonly issues: readonly (FieldIssue | DashboardIssue)[] };

const fieldIssues = (error: z.ZodError): FieldIssue[] =>
  error.issues.map((issue) => ({
    path: issue.path.map((key) => (typeof key === 'symbol' ? String(key) : key)),
    code: issue.code === 'custom' ? 'invalid' : issue.code,
    // The Zod messages name the expected type or limit, never the received value.
    message: issue.message,
  }));

/**
 * The `updatedAt` of a new version of a dashboard: the wall time, but always at least 1 ms after
 * the `updatedAt` of the saved version. The editor uses `updatedAt` as the token of a version
 * (card 1.33), and the wall clock of the Pi can move back (no hardware clock), so two versions
 * must never get the same value [PROPOSED, ADR-0018, row "Editor data states"].
 */
export const nextUpdatedAt = (wallNow: Date, saved: Pick<Dashboard, 'updatedAt'> | null): string => {
  if (saved === null) return wallNow.toISOString();
  const after = Date.parse(saved.updatedAt) + 1;
  return new Date(Math.max(wallNow.getTime(), after)).toISOString();
};

/**
 * Makes the dashboard of a write body: parses the body, fills the ids and `updatedAt`, parses
 * the result with `dashboardSchema` (a repeated `instanceId` fails there) and applies the rules
 * of `validateDashboardWrite` against the saved version (`null` for a new dashboard).
 */
export function buildDashboard(
  body: unknown,
  options: { id: DashboardId; saved: Dashboard | null; updatedAt: string; newId: () => string; registry: WidgetRegistry },
): DashboardBuild {
  const input = dashboardWriteSchema.safeParse(body);
  if (!input.success) return { ok: false, issues: fieldIssues(input.error) };
  const candidate = {
    schemaVersion: 1,
    id: options.id,
    name: input.data.name,
    canvas: input.data.canvas,
    widgets: input.data.widgets.map((widget) => ({ ...widget, instanceId: widget.instanceId ?? options.newId() })),
    updatedAt: options.updatedAt,
  };
  const parsed = dashboardSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, issues: fieldIssues(parsed.error) };
  const rules = validateDashboardWrite(parsed.data, options.saved, { registry: options.registry });
  if (!rules.ok) return { ok: false, issues: rules.issues };
  return { ok: true, dashboard: parsed.data };
}
