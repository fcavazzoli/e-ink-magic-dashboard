// @magicdashboard/display, entry "." (pure, works in the browser): the display contract of
// ADR-0012, `diffBounds`, the file profile and its theme. Future work: the LCD and HAT E
// profiles, palettes and `toPalette` (the HAT E parts of card 1.7 are deferred, ADR-0018), and
// the adapters in "./adapters" (card 1.13b).
export { diffBounds } from './diff.js';
export { encodeFramePng, fileProfile } from './file-profile.js';
export type { DisplayAdapter, DisplayDevice, DisplayProfile } from './profile.js';
export { fileTheme } from './themes.js';
