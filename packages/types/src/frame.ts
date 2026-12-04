import type { WidgetInstanceId } from './ids.js';

// Geometry and frames
export type Rgb = readonly [r: number, g: number, b: number];
export type Rect = { x: number; y: number; w: number; h: number };
export type PaletteEntry = { index: number; nominalRgb: Rgb; measuredRgb: Rgb };
export type Frame = { kind: 'rgb'; width: 800; height: 480; pixels: Uint8Array }; // rgb888, 3 bytes per pixel
export type IndexedFrame = {
  kind: 'indexed';
  width: 800;
  height: 480;
  indices: Uint8Array; // one palette index per pixel
  palette: readonly PaletteEntry[];
};
export type Tile = Rect & { zIndex: number; instanceId: WidgetInstanceId; rgba: Uint8Array };
