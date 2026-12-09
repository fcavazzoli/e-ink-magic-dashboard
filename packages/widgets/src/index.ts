import type { AnyWidget, WidgetRegistry } from '@magicdashboard/sdk/widget';
import calendar from './calendar/index.js';
import clock from './clock/index.js';
import deviceStatus from './device-status/index.js';
import fearGreed from './fear-greed/index.js';
import news from './news/index.js';
import price from './price/index.js';
import rain from './rain/index.js';
import watchlist from './watchlist/index.js';
import weather from './weather/index.js';
import welcome from './welcome/index.js';

// The widget registry (ADR-0011). One import and one entry for each widget, in alphabetical
// order of the id, one entry for each line. The composition root of the server and the editor
// inject `registry` into `core` and the renderer [PROPOSED, ADR-0018]. `pnpm gen widget <id>`
// (card 1.36) adds a new widget here and to `plugins.snapshot.json`.

/** All the widgets, in alphabetical order of the id. */
export const widgets: readonly AnyWidget[] = [
  calendar,
  clock,
  deviceStatus,
  fearGreed,
  news,
  price,
  rain,
  watchlist,
  weather,
  welcome,
];

const byId = new Map(widgets.map((widget) => [widget.id, widget]));

/** The registry of all the widgets. */
export const registry: WidgetRegistry = { get: (widgetType) => byId.get(widgetType), list: () => widgets };
