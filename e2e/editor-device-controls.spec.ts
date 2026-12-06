import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { FAKE_WALL_START_MS, startFakeClockServer, type FakeClockServer } from './fake-clock-server.js';
import { freePort } from './processes.js';

// Card 1.34: previous/next dashboard and a refresh from the editor, which replace the buttons in
// the MVP. The server runs in this process with `createServer({ clock })`, a fake clock and
// `simulateHatE` (the 180 s policy of the HAT (E)): the test moves the time, and nothing waits
// 180 s of real time [PROPOSED, ADR-0018, row "Editor E2E"]. The editor is the production build
// that the server serves with the strict CSP.

const SECOND = 1_000;
const COOLDOWN_MS = 180 * SECOND;
const WALL = '2026-06-01T09:00:00.000Z';

/** The first dashboard of the order: a price widget. */
const first = {
  schemaVersion: 1,
  id: 'first-board',
  name: 'First board',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [
    {
      instanceId: 'first-btc',
      widgetType: 'price',
      widgetVersion: 1,
      layout: { x: 40, y: 40, w: 480, h: 240, zIndex: 0 },
      config: { changeWindow: '24h' },
      bindings: { quote: { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'USD' } } },
    },
  ],
  updatedAt: WALL,
};

/** The last dashboard of the order: no widget, so its frame is different from the first one. */
const last = { schemaVersion: 1, id: 'last-board', name: 'Last board', canvas: { width: 800, height: 480, background: 'bg' }, widgets: [], updatedAt: WALL };

let dataDir: string;
let device: FakeClockServer | undefined;

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-device-'));
  device = await startFakeClockServer({ dataDir, port: await freePort(), simulateHatE: true, dashboards: [first, last] });
});

test.afterEach(async () => {
  const testInfo = test.info();
  // A failed test gets the log of the server as an attachment: the server runs in this process.
  if (device !== undefined && testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach('server-log', { body: device.logs(), contentType: 'text/plain' });
  }
  await device?.stop();
  device = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

test('next on the last dashboard activates the first one, and a refresh in the cooldown waits for the 180 s', async ({ page }) => {
  const h = device as FakeClockServer;
  const framePath = h.server.framePath;
  /** The monotonic time of each refresh that the file adapter completed. */
  const presented: number[] = [];
  h.server.bus.subscribe('refresh.completed', () => void presented.push(h.monotonicNow()));
  const frame = () => readFile(framePath);
  const frameFile = async () => {
    const info = await stat(framePath, { bigint: true });
    return `${info.ino}:${info.mtimeNs}`;
  };
  /** The PNG of the file profile for a saved dashboard, rendered now (it does not touch the display). */
  const previewOf = async (dashboard: { id: string }) => {
    const response = await h.server.api.inject({
      method: 'POST',
      url: `/api/dashboards/${dashboard.id}/preview?profile=file`,
      headers: { host: '127.0.0.1', 'content-type': 'application/json' },
      payload: JSON.stringify(h.server.store.dashboards.list().find((saved) => saved.id === dashboard.id)),
    });
    expect(response.statusCode).toBe(200);
    return response.rawPayload;
  };

  // The boot refresh of the first dashboard (the first of the order) after the coalescing window.
  await h.advance(15 * SECOND);
  expect(presented).toHaveLength(1);
  const bootFrame = await frame();

  const violations = await recordCspViolations(page);
  await page.goto(`${h.origin}/`);
  const controls = page.getByRole('region', { name: 'Device controls' });
  const active = page.getByTestId('active-dashboard');
  const display = page.getByTestId('display-state');
  const nextRefresh = page.getByTestId('next-refresh');
  const commandStatus = controls.getByRole('status', { name: 'Command status' });
  await expect(active).toHaveText('First board');
  await expect(display).toHaveText('IDLE');
  await expect(nextRefresh).toHaveText('Not scheduled');

  // "Previous" on the first dashboard wraps to the last one. The display waits for the cooldown
  // of the boot refresh, and then the file adapter receives the frame of the last dashboard.
  await controls.getByRole('button', { name: 'Previous dashboard' }).click();
  await expect(commandStatus).toHaveText('The device accepted “Previous dashboard”.');
  await expect(active).toHaveText('Last board');
  await h.settle();
  await expect(display).toHaveText('WAITING');
  await h.advance(COOLDOWN_MS);
  expect(presented).toHaveLength(2);
  const lastFrame = await frame();
  expect(lastFrame.equals(bootFrame)).toBe(false);
  expect(lastFrame.equals(await previewOf(last))).toBe(true);
  await expect(display).toHaveText('IDLE');

  // "Next" on the last dashboard activates the first one, and after the cooldown the file adapter
  // receives the frame of the first dashboard.
  await controls.getByRole('button', { name: 'Next dashboard' }).click();
  await expect(commandStatus).toHaveText('The device accepted “Next dashboard”.');
  await expect(active).toHaveText('First board');
  expect(h.server.settings.get().activeDashboardId).toBe(first.id);
  await h.settle();
  await h.advance(COOLDOWN_MS);
  expect(presented).toHaveLength(3);
  const firstFrame = await frame();
  expect(firstFrame.equals(lastFrame)).toBe(false);
  expect(firstFrame.equals(await previewOf(first))).toBe(true);
  await expect(display).toHaveText('IDLE');
  const presentedAtMono = presented[2] as number;

  // "Refresh" 30 s after that refresh: the editor shows the time of the scheduled refresh, 180 s
  // after the last refresh, and the file adapter receives nothing before that time.
  await h.advance(30 * SECOND);
  const fileBefore = await frameFile();
  await controls.getByRole('button', { name: 'Refresh the display' }).click();
  await expect(commandStatus).toHaveText('The device accepted “Refresh the display”.');
  await h.settle();
  const scheduledAt = new Date(FAKE_WALL_START_MS + presentedAtMono + COOLDOWN_MS).toISOString();
  await expect(display).toHaveText('WAITING');
  await expect(nextRefresh.locator('time')).toHaveAttribute('datetime', scheduledAt);
  await expect(nextRefresh).toContainText('the display waits until this time');
  const shown = await page.evaluate((iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(iso)), scheduledAt);
  await expect(nextRefresh.locator('time')).toHaveText(shown);

  // One second before the end of the cooldown: no present.
  await h.advance(presentedAtMono + COOLDOWN_MS - SECOND - h.monotonicNow());
  expect(presented).toHaveLength(3);
  expect(await frameFile()).toBe(fileBefore);
  await expect(display).toHaveText('WAITING');

  // At the end of the cooldown, the forced refresh presents (the same dashboard: the same bytes).
  await h.advance(SECOND);
  expect(presented).toHaveLength(4);
  expect((presented[3] as number) - presentedAtMono).toBeGreaterThanOrEqual(COOLDOWN_MS);
  expect(await frameFile()).not.toBe(fileBefore);
  await expect(display).toHaveText('IDLE');
  await expect(nextRefresh).toHaveText('Not scheduled');

  // The budget of the editor: 3 commands were sent, so 5 more fill the 8 of one minute (real time
  // of the browser). Each command, with the requests that its SSE messages cause, costs at most
  // 7 API requests, so 8 commands stay under the 60 requests in one minute of the rate limit.
  const apiRequests: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/')) apiRequests.push(`${request.method()} ${pathname}`);
  });
  const next = controls.getByRole('button', { name: 'Next dashboard' });
  for (const name of ['Last board', 'First board', 'Last board', 'First board', 'Last board']) {
    await next.click();
    await expect(commandStatus).toContainText('The device accepted “Next dashboard”.');
    await expect(active).toHaveText(name);
    await h.settle();
    await expect(display).toHaveText('WAITING');
  }
  for (const label of ['Previous dashboard', 'Next dashboard', 'Refresh the display']) {
    await expect(controls.getByRole('button', { name: label })).toBeDisabled();
  }
  await expect(commandStatus).toContainText('The editor sent 8 commands in the last minute');
  expect(apiRequests.filter((request) => request === 'POST /api/commands')).toHaveLength(5);
  expect(apiRequests.length).toBeLessThanOrEqual(5 * 7);
  expect(await violations()).toEqual([]);
});
