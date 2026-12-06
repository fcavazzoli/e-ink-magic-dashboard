import type { IndexedFrame } from '@magicdashboard/types';
import type { DisplayProfile } from '../profile.js';
import { spectra6Theme } from '../themes.js';
import { packNibbles } from './pack-nibbles.js';
import { SPECTRA6 } from './palette.js';
import { hatERefreshPolicy } from './refresh-policy.js';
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
