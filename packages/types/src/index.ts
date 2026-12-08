// @magicdashboard/types: the core contracts of architecture §5 (ADR-0015). Depends only on zod.
export type {
  CapabilityId,
  ConnectionId,
  DashboardId,
  FontId,
  ProviderId,
  SnapshotKey,
  WidgetInstanceId,
} from './ids.js';
export type { Frame, IndexedFrame, PaletteEntry, Rect, Rgb, Tile } from './frame.js';
export { themeTokens } from './theme.js';
export type { Theme, ThemeToken } from './theme.js';
export { imageRefSchema } from './render.js';
export type { Ctx, ImageRef, SlotError, SlotErrorCode, SlotState, Snapshot } from './render.js';
export {
  PANEL_HEIGHT,
  PANEL_WIDTH,
  PASTEBOARD,
  bindingSchema,
  dashboardSchema,
  dashboardWriteSchema,
  isOnPanel,
  isOnPasteboard,
  widgetInstanceInputSchema,
  widgetInstanceSchema,
} from './dashboard.js';
export type { Binding, Dashboard, DashboardWrite, WidgetInstance, WidgetInstanceInput } from './dashboard.js';
export type { Clock } from './clock.js';
export type { DisplayCapabilities, PresentRequest, RefreshPolicy } from './display.js';
export { commandSchema } from './commands.js';
export type { Command, CommandSource, RedactedCommand } from './commands.js';
export type { DisplayFailure, DisplayFailureKind, DomainEvent } from './events.js';
