import { encode } from 'fast-png';
import type { Frame } from '@magicdashboard/types';
import type { DisplayProfile } from './profile.js';
import { fileTheme } from './themes.js';

/**
 * Encodes a `Frame` as an 8-bit RGB PNG with `fast-png` (pure JS, also in the browser)
 * [PROPOSED, ADR-0018]. `display` cannot import the renderer (architecture §4), so it has its
 * own encoder with the same library and options as `encodePng` of the renderer.
 */
export const encodeFramePng = (frame: Frame): Uint8Array =>
  encode({ width: frame.width, height: frame.height, data: frame.pixels, channels: 3, depth: 8 });

/**
 * The PNG file profile (ADR-0012): free RGB, no quantization, no cooldown. The file adapter
 * ("./adapters", `fileDevice`) writes the bytes of `encode`. Its refresh policy is [PROPOSED, ADR-0012].
 */
export const fileProfile: DisplayProfile<Frame> = {
  id: 'file',
  toPalette: (frame) => frame,
  encode: encodeFramePng,
  refreshPolicy: { minIntervalMs: 0, maxPartialsBeforeFull: 0 },
  capabilities: { partial: false },
  theme: fileTheme,
};
