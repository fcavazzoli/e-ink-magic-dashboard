import * as nodeFs from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import { encodeIndexedFramePng } from '@magicdashboard/display';
import type { IndexedFrame } from '@magicdashboard/types';

import type { EventBus } from '../bus/event-bus.js';
import type { Logger } from '../logger/logger.js';

/** The part of `node:fs/promises` that the writer uses (tests give one that fails). */
export type PanelPreviewFs = Pick<typeof nodeFs, 'writeFile' | 'rename' | 'rm'>;

export type PanelPreviewFileOptions = {
  /** The PNG file (`<dataDir>/frame.png`, the same file as the file profile). */
  path: string;
  bus: EventBus;
  /** The final frame of the last successful present (`coordinator.lastPresentedFrame`). */
  lastPresentedFrame: () => IndexedFrame | null;
  logger: Logger;
  /** Default: `node:fs/promises`. */
  fs?: PanelPreviewFs;
};

export type PanelPreviewFile = {
  /** Stops to listen to the bus. */
  stop(): void;
  /** Resolves when no write is in progress. */
  settled(): Promise<void>;
};

/**
 * With the profile `hat-e`, the server keeps `<dataDir>/frame.png` (card 3.4) [PROPOSED, ADR-0018,
 * row "Panel preview file"]: after each `refresh.completed`, the PNG of the frame that is on the
 * panel, painted with the `measuredRgb` of each panel code (the same painting as the `hat-e`
 * preview of the editor). It subscribes to the bus (AGENTS.md rule 7) and only reads the last
 * presented frame of the coordinator: it never touches the display. A failed write is a warning
 * in the log, never a failed refresh, so a disk error does not cause more panel refreshes. The
 * write is atomic (temporary file in the same folder, then `rename`), so a reader never sees half a file.
 * The file is the frame of the last successful present, not a live view of the panel: a failed
 * present (it can leave a part of a refresh) and a switch from the profile `file` do not change
 * or remove it, because most failures do not touch the panel and the `refresh.failed` event does not
 * tell which kind of failure it was.
 */
export const createPanelPreviewFile = (options: PanelPreviewFileOptions): PanelPreviewFile => {
  const fs = options.fs ?? nodeFs;
  const temporary = join(dirname(options.path), `.${basename(options.path)}.tmp`);
  let queue: Promise<void> = Promise.resolve();

  const write = async (frame: IndexedFrame): Promise<void> => {
    try {
      await fs.writeFile(temporary, encodeIndexedFramePng(frame));
      await fs.rename(temporary, options.path);
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => undefined);
      options.logger.warn({ err: error, path: options.path }, 'the preview PNG of the panel was not written (the panel refresh is not affected)');
    }
  };

  const unsubscribe = options.bus.subscribe('refresh.completed', () => {
    const frame = options.lastPresentedFrame();
    if (frame === null) return;
    queue = queue.then(() => write(frame));
  });

  return {
    stop: unsubscribe,
    settled: () => queue,
  };
};
