import { defineWidget, z, type AnyCapability, type Assets, type RenderProps, type WidgetRegistry, type AnyWidget } from '@magicdashboard/sdk/widget';
import type { CapabilityId, Ctx, Dashboard, Frame, Rgb, Theme, WidgetInstance } from '@magicdashboard/types';

// Shared fixtures of the renderer tests. Not exported by the package.

/** The values of the file theme (ADR-0016). The renderer cannot import `display`. */
export const theme = {
  colors: { fg: '#111111', bg: '#ffffff', muted: '#6b6b6b', positive: '#1a7f37', negative: '#cf222e', accent: '#0969da', warning: '#bf8700' },
  fonts: { body: 'inter-400', display: 'inter-700' },
} as unknown as Theme;

export const rgb = (hex: string): Rgb => [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];

export const synced: Ctx = { now: new Date('2026-12-04T12:00:00Z'), locale: 'en-US', timeZone: 'UTC' };
export const unsynced: Ctx = { ...synced, now: null };

/** A capability without the `capabilities` package (the renderer does not import it). */
export const textCapability: AnyCapability = {
  id: 'test.text' as CapabilityId,
  query: z.object({}),
  data: z.object({ text: z.string() }),
  examples: { full: { text: 'full' }, minimal: { text: '' } },
};

const anySize = { w: 1, h: 1 };
const sizes = { min: anySize, default: anySize, max: { w: 800, h: 480 } };

/** A widget without slots that draws the tree of `render`. */
export const widget = (id: string, render: (props: RenderProps<Record<string, never>, z.ZodObject>) => unknown): AnyWidget =>
  defineWidget({
    id,
    version: 1,
    name: { es: id, en: id },
    data: {},
    config: z.object({}),
    size: sizes,
    freshness: { maxAgeMs: 60_000 },
    render,
  }) as unknown as AnyWidget;

/** A widget that fills its box with one theme token. */
export const block = (id: string, token: keyof Theme['colors']): AnyWidget =>
  widget(id, ({ size, theme: t }) => ({
    type: 'div',
    props: { style: { display: 'flex', width: size.w, height: size.h, backgroundColor: t.colors[token] } },
    key: null,
  }));

export const registryOf = (...widgets: AnyWidget[]): WidgetRegistry => ({
  get: (type) => widgets.find((w) => w.id === type),
  list: () => widgets,
});

export const noAssets: Assets = {
  resolve: () => null,
  local: (file) => {
    throw new Error(`No local file ${file}`);
  },
};

let next = 0;
export const instance = (widgetType: string, layout: Partial<WidgetInstance['layout']> = {}, rest: Partial<WidgetInstance> = {}): WidgetInstance =>
  ({
    instanceId: rest.instanceId ?? `w${String(next++).padStart(3, '0')}`,
    widgetType,
    widgetVersion: 1,
    layout: { x: 0, y: 0, w: 100, h: 100, zIndex: 0, ...layout },
    config: {},
    bindings: {},
    ...rest,
  }) as WidgetInstance;

export const dashboard = (widgets: WidgetInstance[], background: Dashboard['canvas']['background'] = 'bg'): Dashboard =>
  ({
    schemaVersion: 1,
    id: 'test',
    name: 'Test',
    canvas: { width: 800, height: 480, background },
    widgets,
    updatedAt: '2026-12-04T12:00:00Z',
  }) as Dashboard;

export const pixel = (frame: Frame, x: number, y: number): Rgb => {
  const i = (y * frame.width + x) * 3;
  return [frame.pixels[i] as number, frame.pixels[i + 1] as number, frame.pixels[i + 2] as number];
};

type Box = { x: number; y: number; w: number; h: number };

/** The number of pixels of `box` with exactly the color `color`. */
export const count = (frame: Frame, box: Box, color: Rgb): number => {
  let n = 0;
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      const [r, g, b] = pixel(frame, x, y);
      if (r === color[0] && g === color[1] && b === color[2]) n++;
    }
  }
  return n;
};

/** `true` if the two frames have the same pixels outside `box`. */
export const sameOutside = (a: Frame, b: Frame, box: Box): boolean => {
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      if (x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h) continue;
      const i = (y * a.width + x) * 3;
      if (a.pixels[i] !== b.pixels[i] || a.pixels[i + 1] !== b.pixels[i + 1] || a.pixels[i + 2] !== b.pixels[i + 2]) return false;
    }
  }
  return true;
};
