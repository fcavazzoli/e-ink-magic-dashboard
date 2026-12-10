// @magicdashboard/display, entry "." (pure, works in the browser): the display contract of
// ADR-0012, `diffBounds`, the file profile and its theme, and the pure parts of the HAT (E)
// profile (card 1.7: palette, theme, `toPalette`, `packNibbles`, refresh policy, and the
// painter of the preview). Future work: the LCD profile. The adapters are in the entry
// "./adapters" (server only): this entry never exports them. The HAT (E) adapter (card 3.2) is in `./adapters`.
export { diffBounds } from './diff.js';
export { encodeFramePng, fileProfile } from './file-profile.js';
export { packNibbles } from './hat-e/pack-nibbles.js';
export { SPECTRA6 } from './hat-e/palette.js';
export { encodeIndexedFramePng, paintIndexedFrame } from './hat-e/preview.js';
export { hatE, hatEPartial } from './hat-e/profile.js';
export { hatEPartialRefreshPolicy, hatERefreshPolicy } from './hat-e/refresh-policy.js';
export { DIRECT_MAPPING_DISTANCE, ditherToPalette } from './hat-e/to-palette.js';
export type { DitherOptions } from './hat-e/to-palette.js';
export type { DisplayAdapter, DisplayDevice, DisplayProfile } from './profile.js';
export { onlyCodes, packWindow, patchWindow, planWindow } from './window.js';
export { fileTheme, spectra6Theme } from './themes.js';
