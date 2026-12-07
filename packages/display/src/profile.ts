import type { DisplayCapabilities, DisplayFailure, Frame, IndexedFrame, PaletteEntry, PresentRequest, RefreshPolicy, Theme } from '@magicdashboard/types';

// The display contract of ADR-0012 (entry ".", pure: it works in the browser). A profile is
// the family of pure parts that must match for one display; only the coordinator has the
// adapter (INV-015). The adapters are in "./adapters" (the file adapter: card 1.13b).

/** The port of a physical (or simulated) display. Only the coordinator uses it. */
export interface DisplayAdapter {
  /** Opens ports (SPI, GPIO, file); does not touch the panel. */
  initialize(): Promise<void>;
  /** Panel init + transfer + wait for BUSY with a timeout. */
  present(req: PresentRequest): Promise<void>;
  /**
   * Deep sleep, and it ALWAYS cuts PWR, also when the sleep command fails. Rejects only if it
   * could not cut PWR. Valid also if nothing was presented before.
   */
  sleep(): Promise<void>;
  /** Closes ports. */
  dispose(): Promise<void>;
}

/**
 * The pure parts of one display (Abstract Factory, ADR-0012). `F` is the frame type that
 * `toPalette` makes, so `encode` receives exactly that type.
 */
export type DisplayProfile<F extends Frame | IndexedFrame> = {
  /** 'file', 'lcd', 'hat-e', ...: to add a display, add a profile. */
  readonly id: string;
  /** Absent = free RGB. */
  readonly palette?: readonly PaletteEntry[];
  /** Quantize + dithering (Strategy). */
  readonly toPalette: (frame: Frame) => F;
  /** The native format of the display; only the presenter uses it. */
  readonly encode: (frame: F) => Uint8Array;
  readonly refreshPolicy: RefreshPolicy;
  readonly capabilities: DisplayCapabilities;
  readonly theme: Theme;
};

/**
 * What the coordinator receives: the pure profile + the adapter (only the coordinator has it).
 * `failureOf` (card 2.14) gives the kind and the fixed code of an error of the adapter, for the
 * metrics; without it, each failure is `{ kind: 'other', code: 'unknown' }`. It never reads the
 * text of the error (AGENTS.md rule 9).
 */
export type DisplayDevice<F extends Frame | IndexedFrame> = {
  profile: DisplayProfile<F>;
  adapter: DisplayAdapter;
  failureOf?: (error: unknown) => DisplayFailure;
};
