import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SPECTRA6 } from '@magicdashboard/display';
import type { IndexedFrame } from '@magicdashboard/types';
import { decode } from 'fast-png';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEventBus } from '../bus/event-bus.js';
import { createFakeClock } from '../clock/fake-clock.js';
import { createLogger } from '../logger/logger.js';
import { createPanelPreviewFile, type PanelPreviewFs } from './panel-preview-file.js';

let folder: string;
beforeEach(async () => {
  folder = await nodeFs.mkdtemp(join(tmpdir(), 'panel-preview-'));
});
afterEach(async () => {
  await nodeFs.rm(folder, { recursive: true, force: true });
});

/** A white frame (code 1) whose first two pixels are red (code 3) and blue (code 5). */
const indices = new Uint8Array(800 * 480).fill(1);
indices.set([3, 5]);
const frame: IndexedFrame = { kind: 'indexed', width: 800, height: 480, indices, palette: SPECTRA6 };

const setup = (options: { fs?: PanelPreviewFs; presented?: IndexedFrame | null } = {}) => {
  const lines: string[] = [];
  const logger = createLogger({ clock: createFakeClock({ wall: '2026-12-06T10:00:00Z', bootId: 'b' }), level: 'warn', destination: { write: (chunk: string) => void lines.push(chunk) } });
  const bus = createEventBus({ onSubscriberError: ({ error }) => { throw error; } });
  const path = join(folder, 'frame.png');
  const writer = createPanelPreviewFile({ path, bus, logger, lastPresentedFrame: () => (options.presented === undefined ? frame : options.presented), ...(options.fs === undefined ? {} : { fs: options.fs }) });
  const completed = async () => {
    bus.publish({ type: 'refresh.completed', frameHash: 'h' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    await writer.settled();
  };
  return { path, lines, writer, completed };
};

describe('the preview file of the panel (profile hat-e, card 3.4)', () => {
  it('after a refresh, frame.png shows the frame on the panel in the measured colors', async () => {
    const t = setup();
    await t.completed();
    const png = decode(await nodeFs.readFile(t.path));
    expect([png.width, png.height]).toEqual([800, 480]);
    expect([...png.data.subarray(0, 3 * 3)]).toEqual([255, 0, 0, 0, 0, 255, 255, 255, 255]);
  });

  it('a write that fails is only a warning: the previous file stays, no temporary file is left, and the next refresh writes again', async () => {
    let failRename = true;
    const fs: PanelPreviewFs = {
      writeFile: nodeFs.writeFile,
      rm: nodeFs.rm,
      rename: async (from, to) => {
        if (failRename) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
        await nodeFs.rename(from, to);
      },
    };
    const t = setup({ fs });
    await nodeFs.writeFile(t.path, 'previous');
    await t.completed();
    expect(await nodeFs.readFile(t.path, 'utf8')).toBe('previous');
    expect(await nodeFs.readdir(folder)).toEqual(['frame.png']);
    expect(t.lines.join('')).toMatch(/the preview PNG of the panel was not written/);

    failRename = false;
    await t.completed();
    expect(decode(await nodeFs.readFile(t.path)).width).toBe(800);
  });

  it('writes nothing when the coordinator has no presented frame, and nothing after stop()', async () => {
    const none = setup({ presented: null });
    await none.completed();
    expect(await nodeFs.readdir(folder)).toEqual([]);

    const stopped = setup();
    stopped.writer.stop();
    await stopped.completed();
    expect(await nodeFs.readdir(folder)).toEqual([]);
  });
});
