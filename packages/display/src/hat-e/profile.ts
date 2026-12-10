import type { IndexedFrame } from '@magicdashboard/types';
import type { DisplayProfile } from '../profile.js';
import { spectra6Theme } from '../themes.js';
import { packNibbles } from './pack-nibbles.js';
import { SPECTRA6 } from './palette.js';
import { hatEPartialRefreshPolicy, hatERefreshPolicy } from './refresh-policy.js';
import { DIRECT_MAPPING_DISTANCE, ditherToPalette } from './to-palette.js';

/**
 * The pure parts of the Waveshare 7.3" HAT (E) (ADR-0012): the Spectra 6 palette, the dithering
 * of ADR-0016, the 4-bit encoding of ADR-0009, the 180 s policy and the theme of palette colors.
 * The adapter (the Python helper, card 3.2, ADR-0021) is `hatEDevice` in `./adapters`; the
 * server uses it with `profile: "hat-e"` (card 3.4). The preview (`?profile=hat-e`) and `pnpm render --profile hat-e` use only
 * `toPalette` and paint the codes with `encodeIndexedFramePng`.
 */
export const hatE: DisplayProfile<IndexedFrame> = {
  id: 'hat-e',
  palette: SPECTRA6,
  toPalette: (frame) => ditherToPalette(frame, SPECTRA6, { directDistance: DIRECT_MAPPING_DISTANCE }),
  encode: packNibbles,
  refreshPolicy: hatERefreshPolicy,
  capabilities: { partial: false },
  theme: spectra6Theme,
};

/**
 * The HAT (E) profile with the windowed refresh (command 0x83) of ADR-0031 [PROPOSED]. NOT TESTED
 * ON THE PANEL: the server uses it only with `hatEPartial: true`. x and the width of the window
 * are multiples of 4 (all the known drivers), one window for each refresh, a full refresh when
 * the window is larger than half of the screen. A window with only black and white pixels can use
 * the fast frame rate (register 0x30 = 0x07): it makes colors paler, not black and white.
 */
export const hatEPartial: DisplayProfile<IndexedFrame> = {
  ...hatE,
  refreshPolicy: hatEPartialRefreshPolicy,
  capabilities: { partial: { alignX: 4, alignW: 4, maxWindows: 1, maxAreaRatio: 0.5, fastCodes: [0, 1] } },
};
