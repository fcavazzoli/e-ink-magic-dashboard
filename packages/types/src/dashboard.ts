import { z } from 'zod';
import { idSchema } from './ids.js';
import { themeTokens } from './theme.js';

// Dashboard model (schemaVersion 1). core adds the validations that need the widget registry.

// The panel and the pasteboard around it [PROPOSED, ADR-0026]. A layout is in the coordinates of
// the panel: the frame of the panel goes from (0, 0) to (800, 480). The editor shows a larger
// pasteboard around the frame, as the canvas of a design tool, so a widget can wait beside the
// frame. Only a widget that is fully inside the frame is on the panel (`isOnPanel`): the renderer
// draws only those, so the panel never shows a cut widget.
export const PANEL_WIDTH = 800;
export const PANEL_HEIGHT = 480;
/** The pasteboard: one panel width on each side, one panel height above and below the frame. */
export const PASTEBOARD = { minX: -PANEL_WIDTH, minY: -PANEL_HEIGHT, maxX: 2 * PANEL_WIDTH, maxY: 2 * PANEL_HEIGHT } as const;

type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** `true` when the box is fully inside the frame of the panel: the panel shows it. */
export const isOnPanel = (box: Box): boolean => box.x >= 0 && box.y >= 0 && box.x + box.w <= PANEL_WIDTH && box.y + box.h <= PANEL_HEIGHT;

/** `true` when the box is fully inside the pasteboard (the frame included). */
export const isOnPasteboard = (box: Box): boolean =>
  box.x >= PASTEBOARD.minX && box.y >= PASTEBOARD.minY && box.x + box.w <= PASTEBOARD.maxX && box.y + box.h <= PASTEBOARD.maxY;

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
  // A layout can be outside the frame, on the pasteboard [PROPOSED, ADR-0026]; core checks that
  // the whole box is on the pasteboard. Before ADR-0026, `x` and `y` were at least 0: each saved
  // layout stays valid.
  layout: z.object({
    x: z.number().int().min(PASTEBOARD.minX),
    y: z.number().int().min(PASTEBOARD.minY),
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
  canvas: z.object({ width: z.literal(PANEL_WIDTH), height: z.literal(PANEL_HEIGHT), background: z.enum(themeTokens) }),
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
