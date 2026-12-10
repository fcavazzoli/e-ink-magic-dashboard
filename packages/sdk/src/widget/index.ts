// @magicdashboard/sdk/widget: the entry point for widget authors (ADR-0011). Types, the
// widget factory, the SlotState rules, the standard tiles and the format helpers. No runtime
// of the server: the renderer and the editor call `renderWidget`.
export { z } from 'zod';
export { defineWidget, movedBy, slot } from './define.js';
export type {
  AnyCapability,
  AnySlot,
  AnyWidget,
  Assets,
  ReadySlotState,
  RedrawRule,
  RenderProps,
  Size,
  Slot,
  SlotInput,
  SlotValue,
  WidgetDefinition,
  WidgetInput,
  WidgetRegistry,
} from './define.js';
export type { JsxElement, StyleValue, WidgetChild, WidgetElement } from './element.js';
export { fmt } from './fmt.js';
export type { ClockParts, HourCycle } from './fmt.js';
export { frameConfig, frameStyles, tileFrame } from './frame.js';
export type { FrameStyle, TileFrame } from './frame.js';
export { renderWidget, withUnsyncedIndicator } from './render.js';
export { toSlotState } from './slot-state.js';
export { ErrorTile, LoadingTile, NotAvailableTile, StaleBadge, UnboundTile, UnsyncedIndicator } from './tiles.js';
export { HEAVY, PrecipitationChart, hourLabel } from './precipitation.js';
export type { PrecipitationHour } from './precipitation.js';
