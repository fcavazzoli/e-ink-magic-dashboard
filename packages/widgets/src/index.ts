import type { AnyWidget, WidgetRegistry } from '@magicdashboard/sdk/widget';
import deviceStatus from './device-status/index.js';
import price from './price/index.js';
import welcome from './welcome/index.js';

// The widget registry (ADR-0011). One import and one entry for each widget, in alphabetical
// order of the id. The composition root of the server and the editor inject `registry` into
// `core` and the renderer [PROPOSED, ADR-0018]. Until `pnpm turbo gen widget` exists (card
// 1.36), a new widget is added here by hand.

/** All the widgets, in alphabetical order of the id. */
export const widgets: readonly AnyWidget[] = [deviceStatus, price, welcome];

const byId = new Map(widgets.map((widget) => [widget.id, widget]));

/** The registry of all the widgets. */
export const registry: WidgetRegistry = { get: (widgetType) => byId.get(widgetType), list: () => widgets };
