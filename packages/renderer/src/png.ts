import { encode } from 'fast-png';
import type { Frame } from '@magicdashboard/types';

/** Encodes a `Frame` as an 8-bit RGB PNG with `fast-png` [PROPOSED, ADR-0003]. */
export const encodePng = (frame: Frame): Uint8Array =>
  encode({ width: frame.width, height: frame.height, data: frame.pixels, channels: 3, depth: 8 });
