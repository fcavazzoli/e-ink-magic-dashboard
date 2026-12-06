import { validateDashboardWrite, type DashboardIssue } from '@magicdashboard/core';
import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import { dashboardSchema, widgetInstanceSchema, type Dashboard, type DashboardId } from '@magicdashboard/types';
import { z } from 'zod';

/**
 * The body of `POST /api/dashboards`, `PUT /api/dashboards/:id` and of the preview (card 1.25,
 * 1.29) [PROPOSED, ADR-0018]. As `dashboardSchema`, but the server owns `id` and `updatedAt`
 * (a value in the body is ignored), `schemaVersion` can be absent, and a new instance can come
 * without `instanceId`: the server gives it a UUID v4 (`crypto.randomUUID`). The saved
 * `widgetInstanceSchema` still requires it.
 */
const dashboardWriteSchema = z.object({
  schemaVersion: z.literal(1).optional(),
  name: dashboardSchema.shape.name,
  canvas: dashboardSchema.shape.canvas,
  widgets: z.array(widgetInstanceSchema.extend({ instanceId: widgetInstanceSchema.shape.instanceId.optional() })).max(50),
});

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
