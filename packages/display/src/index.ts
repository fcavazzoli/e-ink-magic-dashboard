// @magicdashboard/display, entry "." (pure, works in the browser): the display contract of
// ADR-0012, `diffBounds`, the file profile and its theme, and the HAT E refresh policy (only
// the policy: card 1.13b, `simulateHatE`). Future work: the LCD and HAT E profiles, palettes
// and `toPalette` (the HAT E parts of card 1.7 are deferred, ADR-0018). The adapters are in
// the entry "./adapters" (server only): this entry never exports them.
export { diffBounds } from './diff.js';
export { encodeFramePng, fileProfile } from './file-profile.js';
export { hatERefreshPolicy } from './hat-e/refresh-policy.js';
export type { DisplayAdapter, DisplayDevice, DisplayProfile } from './profile.js';
export { fileTheme } from './themes.js';
