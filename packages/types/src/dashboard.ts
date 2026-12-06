import { z } from 'zod';
import { idSchema } from './ids.js';
import { themeTokens } from './theme.js';

// Dashboard model (schemaVersion 1). core adds the validations that need the widget registry.

export const bindingSchema = z.object({
  providerId: idSchema<'ProviderId'>(),
  connectionId: idSchema<'ConnectionId'>().optional(),
  query: z.record(z.string(), z.unknown()),
});
export type Binding = z.infer<typeof bindingSchema>;

export const widgetInstanceSchema = z.object({
  instanceId: idSchema<'WidgetInstanceId'>(),
  widgetType: z.string().min(1), // plugin id, for example 'price'
  widgetVersion: z.number().int().positive(),
  layout: z.object({
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    w: z.number().int().positive(),
    h: z.number().int().positive(),
    zIndex: z.number().int().min(0).max(999),
  }),
  config: z.record(z.string(), z.unknown()),
  bindings: z.record(z.string(), z.union([bindingSchema, z.array(bindingSchema), z.null()])), // null = unbound
});
export type WidgetInstance = z.infer<typeof widgetInstanceSchema>;

export const dashboardSchema = z.object({
  schemaVersion: z.literal(1),
  id: idSchema<'DashboardId'>(),
  name: z.string().min(1).max(80),
  canvas: z.object({ width: z.literal(800), height: z.literal(480), background: z.enum(themeTokens) }),
  widgets: z
    .array(widgetInstanceSchema)
    .max(50)
    .superRefine((widgets, ctx) => {
      // The renderer, Tile, GET /api/data/:instanceId and the editor identify a widget by instanceId.
      const seen = new Set<string>();
      widgets.forEach((widget, index) => {
        if (seen.has(widget.instanceId)) {
          ctx.addIssue({ code: 'custom', message: 'Repeated instanceId', path: [index, 'instanceId'], input: widget.instanceId });
        }
        seen.add(widget.instanceId);
      });
    }),
  updatedAt: z.iso.datetime(), // ISO 8601 in UTC; the server sets it with Clock.wallNow()
});
export type Dashboard = z.infer<typeof dashboardSchema>;

// The write body of a dashboard (card 1.25, 1.29) [PROPOSED, ADR-0018]: `POST /api/dashboards`,
// `PUT /api/dashboards/:id` and the preview. The server owns `id` and `updatedAt` (they are not
// in the body; Zod removes them), `schemaVersion` can be absent, and a new instance can come
// without `instanceId`: the server gives it a UUID v4 (`crypto.randomUUID`). The stored format
// does not change: the saved `widgetInstanceSchema` still requires `instanceId`.
export const widgetInstanceInputSchema = widgetInstanceSchema.extend({ instanceId: widgetInstanceSchema.shape.instanceId.optional() });
export type WidgetInstanceInput = z.input<typeof widgetInstanceInputSchema>;

export const dashboardWriteSchema = z.object({
  schemaVersion: z.literal(1).optional(),
  name: dashboardSchema.shape.name,
  canvas: dashboardSchema.shape.canvas,
  widgets: z.array(widgetInstanceInputSchema).max(50),
});
export type DashboardWrite = z.input<typeof dashboardWriteSchema>;
