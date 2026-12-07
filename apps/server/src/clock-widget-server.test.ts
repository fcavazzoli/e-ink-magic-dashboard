import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { HelperRequest, HelperRunner } from '@magicdashboard/display/adapters';
import type { Dashboard, DashboardId, DomainEvent } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFakeClock } from './clock/fake-clock.js';
import { createFakeTimers, type FakeTimers } from './clock/fake-timers.js';
import type { ServerConfig } from './config/server-config.js';
import { createServer, type Server } from './server.js';
import { openJsonStore } from './store/json-store.js';

// Card 2.19 [PROPOSED]: the `clock` widget bound to `time.clock` of the system provider, on the
// server with the profile `hat-e` (180 s between refreshes) and a fake HAT (E) helper. The
// scheduler requests the key each 60 s, but the panel refreshes only when the rounded time
// changes: the snapshot store publishes `snapshot.updated` only for new data, and the
// coordinator skips a frame with the same hash.

const S = 1000;
const MIN = 60 * S;

const board: Dashboard = {
  schemaVersion: 1,
  id: 'clock' as DashboardId,
  name: 'clock',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [
    {
      instanceId: 'clock-1',
      widgetType: 'clock',
      widgetVersion: 1,
      layout: { x: 0, y: 0, w: 800, h: 480, zIndex: 0 },
      config: { showDate: true },
      bindings: { main: { providerId: 'system', query: { stepMinutes: 5 } } },
    },
  ],
  updatedAt: '2026-12-09T12:00:00.000Z',
} as unknown as Dashboard;

let dataDir: string;
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'server-clock-'));
});
afterEach(async () => {
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const configOf = (): ServerConfig => ({
  port: 0,
  bindHost: '127.0.0.1',
  allowedHosts: ['localhost'],
  dataDir,
  profile: 'hat-e',
  simulateHatE: false,
  python: '/usr/bin/python3',
  hatEFast: false,
  environment: 'development',
});

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const flush = async (server: Server) => {
  for (let round = 0; round < 4; round += 1) {
    await tick();
    await server.scheduler.settled();
    await server.coordinator.settled();
    await server.settings.settled();
  }
};

describe('the clock widget on the HAT (E) (card 2.19)', () => {
  it('with a step of 5 min the panel refreshes one time in each step, not at each request, and each frame is new', async () => {
    const { store } = await openJsonStore({ dataDir, widgets: registry });
    await store.dashboards.put(board);

    const clock = createFakeClock({ wall: '2026-12-09T12:00:30.000Z', bootId: 'boot-clock' });
    const timers: FakeTimers = createFakeTimers(clock);
    const presents: { atWall: string; bytes: Uint8Array }[] = [];
    const run: HelperRunner = async (request: HelperRequest) => {
      if (request.args[0] === 'present') presents.push({ atWall: clock.wallNow().toISOString(), bytes: request.input ?? new Uint8Array() });
      return { exitCode: 0, signal: null, timedOut: false, stderr: '' };
    };
    const server = await createServer({
      config: configOf(),
      clock,
      timers,
      random: () => 0,
      logDestination: { write: () => undefined },
      hatE: { run, access: async () => undefined },
    });
    const updates: DomainEvent[] = [];
    server.bus.subscribe('snapshot.updated', (event) => void updates.push(event));
    await server.start();

    // 16 min 15 s, one second at a time; the wall-clock time moves with the monotonic time.
    for (let elapsed = 0; elapsed < 16 * MIN + 15 * S; elapsed += S) {
      timers.advance(S);
      clock.advanceWall(S);
      await flush(server);
    }
    await server.stop();

    // The first frame (12:00), then one frame for each new step: 12:05, 12:10 and 12:15. About 16
    // requests of the key gave only 4 new values.
    expect(updates).toHaveLength(4);
    expect(presents).toHaveLength(4);
    expect(presents.map((p) => p.atWall.slice(11, 16))).toEqual(['12:00', '12:05', '12:10', '12:15']);
    const distinct = new Set(presents.map((p) => Buffer.from(p.bytes).toString('base64')));
    expect(distinct.size).toBe(4);

    const [snapshot] = server.snapshots.list();
    expect(snapshot?.value?.data).toEqual({ time: '2026-12-09T12:15:00.000Z' });
  }, 120_000);
});
