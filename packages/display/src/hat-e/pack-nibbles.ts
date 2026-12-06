import type { IndexedFrame } from '@magicdashboard/types';

/**
 * The native format of the HAT (E) (ADR-0009): 4 bits for each pixel, two pixels for each
 * byte, the LEFT pixel in the HIGH nibble, rows from top to bottom. 800×480 gives 192,000
 * bytes. It packs the panel codes of `indices` as they are (it does not look at the palette).
 * Card 3.1 compares it with the bytes of `getbuffer` of the official driver (card 0.6 fixture).
 */
export const packNibbles = (frame: IndexedFrame): Uint8Array => {
  const { indices, width, height } = frame;
  if (indices.length !== width * height) {
    throw new RangeError(`packNibbles: ${indices.length} indices for a ${width}×${height} frame`);
  }
  // 800 is even, so a byte never holds pixels of two rows.
  const bytes = new Uint8Array(indices.length >> 1);
  for (let i = 0; i < bytes.length; i++) {
    const left = indices[2 * i]!;
    const right = indices[2 * i + 1]!;
    if (left > 0x0f || right > 0x0f) throw new RangeError(`packNibbles: the code ${Math.max(left, right)} does not fit in 4 bits`);
    bytes[i] = (left << 4) | right;
  }
  return bytes;
};
