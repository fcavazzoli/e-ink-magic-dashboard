// @magicdashboard/renderer: widget tree → RGBA tile (Satori + the rasterize port) and the
// composition of the 800×480 frame (ADR-0003). Server only (Node): it reads the font files.
// The default rasterizer is in the entry `@magicdashboard/renderer/resvg`.
export { allowedAttributes, allowedElements, findDisallowed, findMissingGlyphs, findOffThemeColors } from './checks.js';
export type { Disallowed, MissingGlyph, OffThemeColor } from './checks.js';
export { composeFrame } from './compose.js';
export { loadFonts } from './fonts.js';
export type { RendererFont } from './fonts.js';
export { encodePng } from './png.js';
export type { Rasterize } from './rasterize.js';
export { findTextLayoutProblems } from './layout.js';
export type { TextLayoutProblem } from './layout.js';
export { DisallowedTreeError, renderDashboard, renderTile } from './render.js';
export type { DashboardSlots, InstanceSlots, RenderOptions } from './render.js';
export { expand, walkTexts } from './tree.js';
export type { ExpandedNode, HostElement } from './tree.js';
