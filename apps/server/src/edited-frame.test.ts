import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';

import { checkGoldenImage, compareImages, decodePng, GOLDEN_DIFF_FOLDER, goldenModeOf, repoRootOf } from '@magicdashboard/plugin-testing';
import { dashboardSchema } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFakeClock } from './clock/fake-clock.js';
import { createFakeTimers } from './clock/fake-timers.js';
import { FRAME_FILE, createServer, type Server } from './server.js';
import { openJsonStore } from './store/json-store.js';

// The frame golden image of the offline E2E test (card 1.38) [PROPOSED, ADR-0018, row "Frame
// golden image"]. The E2E test (`e2e/edit-to-frame.spec.ts`) edits the dashboard
// `__golden__/edited-dashboard.before.json` in the browser, and the file adapter must receive
// a frame equal to `__golden__/edited-dashboard.png`. A browser does not run in the golden
// container, so this test makes (`pnpm golden:update`) and checks (`pnpm golden:check`, and
// `pnpm turbo test` on the host) that image on the same path without the browser: the same seed,
// the same fake clock and the same times, and a `PUT` of `edited-dashboard.after.json` (the
// document that the edit of the E2E test saves) in place of the editor.

const SECOND = 1_000;
const COOLDOWN_MS = 180 * SECOND;
/** The wall-clock time at the monotonic time 0: the same as `FAKE_WALL_START_MS` of `e2e/fake-clock-server.ts`. */
const WALL_START_MS = Date.parse('2026-06-01T09:00:00.000Z');

const goldenDir = new URL('../__golden__/', import.meta.url);
/** The diff folder of the frame golden images: `pnpm gen` (`tools/gen/names.ts`) makes no widget id with `_`, so no widget diff folder has this name. */
const diffDir = new URL(`${GOLDEN_DIFF_FOLDER}/_frames/`, repoRootOf(goldenDir));
const readDashboard = async (name: string) => dashboardSchema.parse(JSON.parse(await nodeFs.readFile(new URL(name, goldenDir), 'utf8')));

let dataDir: string;
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-edited-frame-'));
});
afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

describe('the frame of the edited dashboard (card 1.38)', () => {
  it('matches its golden images: after the edit and the 180 s cooldown the file adapter receives edited-dashboard.png', async () => {
    const before = await readDashboard('edited-dashboard.before.json');
    const after = await readDashboard('edited-dashboard.after.json');
    const { store } = await openJsonStore({ dataDir, widgets: registry });
    await store.dashboards.put(before);

    const fake = createFakeClock({ bootId: 'e2e-fake-boot' });
    const timers = createFakeTimers(fake);
    const clock = { ...fake, wallNow: () => new Date(WALL_START_MS + fake.monotonicNow()) };
    const server: Server = await createServer({
      config: { port: 0, bindHost: '127.0.0.1', allowedHosts: ['127.0.0.1'], dataDir, profile: 'file', simulateHatE: true, python: '/usr/bin/python3', hatEFast: false, environment: 'development' },
      clock,
      timers,
      random: () => 0,
      logLevel: 'silent',
    });
    const presented: number[] = [];
    server.bus.subscribe('refresh.completed', () => void presented.push(fake.monotonicNow()));
    const settle = async () => {
      for (let round = 0; round < 4; round += 1) {
        await tick();
        await server.scheduler.settled();
        await server.coordinator.settled();
        await server.settings.settled();
      }
    };
    const advance = async (ms: number) => {
      for (let done = 0; done < ms; done += SECOND) {
        timers.advance(Math.min(SECOND, ms - done));
        await settle();
      }
    };
    const frame = async () => decodePng(await nodeFs.readFile(join(dataDir, FRAME_FILE)));

    try {
      await server.start();
      await settle();
      // The boot refresh of the dashboard before the edit.
      await advance(15 * SECOND);
      expect(presented).toHaveLength(1);
      const bootAt = presented[0] as number;
      const bootFrame = await frame();

      // The save of the editor, at the same fake time as in the E2E test.
      const response = await server.api.inject({
        method: 'PUT',
        url: `/api/dashboards/${after.id}`,
        headers: { host: '127.0.0.1', 'content-type': 'application/json' },
        payload: JSON.stringify(after),
      });
      expect(response.statusCode).toBe(200);
      await settle();

      // The cooldown of `simulateHatE`: nothing before 180 s after the boot refresh.
      await advance(bootAt + COOLDOWN_MS - SECOND - fake.monotonicNow());
      expect(presented).toHaveLength(1);
      await advance(SECOND);
      expect(presented).toEqual([bootAt, bootAt + COOLDOWN_MS]);

      // The data of the frame is fresh (`ok`): no time and no time zone of the host is in the frame.
      const data = await server.api.inject({ method: 'GET', url: `/api/data/${after.widgets[0]?.instanceId}`, headers: { host: '127.0.0.1' } });
      expect(data.json()).toMatchObject({ slots: { quote: { status: 'ok' } } });

      const mode = goldenModeOf();
      if (mode === 'skip') return;
      const edited = await frame();
      expect([edited.width, edited.height]).toEqual([800, 480]);
      const result = await checkGoldenImage(edited, { name: 'edited-dashboard', goldenDir, diffDir, mode });
      expect(result.problem).toBeUndefined();
      if (mode === 'compare') {
        // The golden image shows the edit: the frame of the dashboard before the edit does not match it.
        const golden = decodePng(await nodeFs.readFile(new URL('edited-dashboard.png', goldenDir)));
        expect(compareImages(golden, bootFrame).pass).toBe(false);
      }
    } finally {
      await server.stop();
    }
    // 190 steps of the fake clock and full frames: `pnpm golden:update` runs it in an emulated linux/amd64 container.
  }, 60_000);
});
