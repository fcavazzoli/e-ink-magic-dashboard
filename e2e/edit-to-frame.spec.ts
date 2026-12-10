import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { expect, test } from '@playwright/test';

// The golden comparison of the kit (card 1.35): the build of `pnpm e2e` makes `dist` (the server
// has the kit as a development dependency). The E2E files import built files by path, as
// `fake-clock-server.ts` does.
import { checkGoldenImage, compareImages, decodePng, GOLDEN_DIFF_FOLDER, goldenModeOf } from '../packages/plugin-testing/dist/index.js';
import { recordCspViolations } from './csp.js';
import { startFakeClockServer, type FakeClockServer } from './fake-clock-server.js';
import { guardBrowser, guardSockets, offlineResolver, type SocketGuard } from './offline.js';
import { freePort, repoRoot } from './processes.js';

// Card 1.38: the offline E2E test of the whole path editor → server → coordinator → file adapter
// [PROPOSED, ADR-0018, rows "Offline E2E" and "Frame golden image"]. The server runs in this
// process with `createServer({ clock })`, a fake clock and `simulateHatE` (the 180 s policy of the
// HAT (E)), and only the mock providers. The test edits a dashboard in the browser, and checks
// that the edit is persisted, that the coordinator obeys the 180 s cooldown (no real wait: the
// test moves the fake time), and that the file adapter receives a frame equal to the golden image
// `apps/server/__golden__/edited-dashboard.png` (made by `pnpm golden:update` in the container,
// compared with the tolerance of the kit, 0.1 %). A failed comparison writes
// `.golden-diff/_frames/edited-dashboard.{actual,diff}.png`. There is no CI (owner decision): the
// test runs with `pnpm e2e` on this computer.

const SECOND = 1_000;
const COOLDOWN_MS = 180 * SECOND;

const goldenDir = new URL('apps/server/__golden__/', pathToFileURL(`${repoRoot}/`));
const diffDir = new URL(`${GOLDEN_DIFF_FOLDER}/_frames/`, pathToFileURL(`${repoRoot}/`));
const goldenJson = async (name: string): Promise<{ id: string; widgets: { instanceId: string }[]; updatedAt: string }> =>
  JSON.parse(await readFile(new URL(name, goldenDir), 'utf8'));
const withoutUpdatedAt = (dashboard: { updatedAt: string }): Record<string, unknown> => {
  const rest: Record<string, unknown> = { ...dashboard };
  delete rest['updatedAt'];
  return rest;
};

let dataDir: string;
let device: FakeClockServer | undefined;
let sockets: SocketGuard | undefined;
const resolver = offlineResolver();

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-edit-to-frame-'));
  // Guard 1 before the server starts: each TCP client of this process is checked.
  sockets = guardSockets();
  device = await startFakeClockServer({
    dataDir,
    port: await freePort(),
    simulateHatE: true,
    dashboards: [await goldenJson('edited-dashboard.before.json')],
    // Guard 2: the provider `http` of the server has no DNS. No `providers` option: only the mock providers run.
    resolver: resolver.resolve,
  });
});

test.afterEach(async () => {
  const testInfo = test.info();
  if (device !== undefined && testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach('server-log', { body: device.logs(), contentType: 'text/plain' });
  }
  await device?.stop();
  device = undefined;
  sockets?.restore();
  sockets = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

test('offline: an edit in the browser is saved, and after the 180 s cooldown the file adapter receives the golden frame', async ({ page }) => {
  const h = device as FakeClockServer;
  const before = await goldenJson('edited-dashboard.before.json');
  const after = await goldenJson('edited-dashboard.after.json');
  const presented: number[] = [];
  h.server.bus.subscribe('refresh.completed', () => void presented.push(h.monotonicNow()));
  const framePath = h.server.framePath;
  const frameFile = async () => {
    const info = await stat(framePath, { bigint: true });
    return `${info.ino}:${info.mtimeNs}`;
  };
  const golden = decodePng(await readFile(new URL('edited-dashboard.png', goldenDir)));

  // Each guard stops a real attempt, so the empty lists at the end are a proof.
  const browserBlocked = await guardBrowser(page.context(), h.origin);
  await expect(page.goto('http://offline-check.invalid/')).rejects.toThrow();
  expect(browserBlocked).toEqual(['http://offline-check.invalid/']);
  browserBlocked.length = 0;
  // 192.0.2.1 is TEST-NET-1 (RFC 5737): no host answers there. (Port 9 is a bad port of fetch, which fails before a connection.)
  await expect(fetch('http://192.0.2.1:8080/')).rejects.toThrow();
  expect(sockets?.blocked).toEqual(['192.0.2.1:8080']);
  sockets?.blocked.splice(0);

  // The boot refresh of the dashboard before the edit. Its frame is not the golden image.
  await h.advance(15 * SECOND);
  expect(presented).toHaveLength(1);
  const bootAt = presented[0] as number;
  const bootFile = await frameFile();
  expect(compareImages(golden, decodePng(await readFile(framePath))).pass).toBe(false);

  // The edit in the browser: the change window of the price widget, 24h → 7d, then Save.
  const violations = await recordCspViolations(page);
  await page.goto(`${h.origin}/dashboards/${before.id}`);
  await expect(page.getByRole('heading', { name: 'Edited board' })).toBeVisible();
  // A WebSocket does not go through `route`: the guard closes it with `routeWebSocket`.
  // (Playwright injects that guard into each new document, so the probe runs in the editor page.)
  const socketClosed = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const socket = new WebSocket('ws://offline-check.invalid/');
        socket.addEventListener('open', () => resolve(false));
        socket.addEventListener('close', () => resolve(true));
        socket.addEventListener('error', () => resolve(true));
      }),
  );
  expect(socketClosed).toBe(true);
  expect(browserBlocked).toEqual(['ws://offline-check.invalid/']);
  browserBlocked.length = 0;
  const frame = page.getByTestId('widget-frame');
  await expect(frame).toContainText('24h');
  await frame.locator('.widget-move').click();
  const changeWindow = page.getByRole('region', { name: 'Configuration' }).getByRole('radiogroup', { name: 'Change window' });
  await expect(changeWindow.getByRole('radio', { name: '24h' })).toBeChecked();
  // A short list of choices is a segmented control (radio buttons).
  await changeWindow.getByRole('radio', { name: '7d' }).check();
  await expect(frame).toContainText('7d');
  const status = page.getByRole('status', { name: 'Save status' });
  await expect(status).toHaveText('Unsaved changes');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(status).toHaveText('Saved');

  // Persisted: the store and the file `dashboards.json` have the edited dashboard (the expected
  // document `edited-dashboard.after.json`, with a new `updatedAt`), and a reload shows it.
  expect(withoutUpdatedAt(h.server.store.dashboards.get(after.id as never) as never)).toEqual(withoutUpdatedAt(after));
  const file = JSON.parse(await readFile(join(dataDir, 'dashboards.json'), 'utf8')) as { dashboards: { id: string; updatedAt: string }[] };
  const saved = file.dashboards.find((dashboard) => dashboard.id === after.id);
  expect(saved).toBeDefined();
  expect(withoutUpdatedAt(saved as never)).toEqual(withoutUpdatedAt(after));
  expect(saved?.updatedAt).not.toBe(before.updatedAt);
  await page.reload();
  await expect(page.getByTestId('widget-frame')).toContainText('7d');

  // The coordinator waits for the cooldown of the boot refresh (the device controls of the
  // overview show it): no frame 1 s before its end.
  await h.settle();
  await page.getByRole('link', { name: 'Overview' }).click();
  const display = page.getByTestId('display-state');
  await expect(display).toHaveText('WAITING');
  await h.advance(bootAt + COOLDOWN_MS - SECOND - h.monotonicNow());
  expect(presented).toHaveLength(1);
  expect(await frameFile()).toBe(bootFile);

  // At the end of the cooldown the file adapter receives the frame of the edited dashboard: it is
  // equal to the golden image (tolerance of the kit; a failure writes the diff).
  await h.advance(SECOND);
  expect(presented).toEqual([bootAt, bootAt + COOLDOWN_MS]);
  expect(await frameFile()).not.toBe(bootFile);
  // The data of the frame is fresh (`ok`): the frame shows no time, so the time zone of this computer does not change it.
  const data = await h.server.api.inject({ method: 'GET', url: `/api/data/${after.widgets[0]?.instanceId}`, headers: { host: '127.0.0.1' } });
  expect(data.json()).toMatchObject({ slots: { quote: { status: 'ok' } } });
  // `MAGICDASHBOARD_GOLDEN=skip` (a host that draws different pixels, ADR-0018 row "Golden comparison
  // on the host") skips only this comparison; `update` is for the container, so the E2E test compares.
  if (goldenModeOf() !== 'skip') {
    const result = await checkGoldenImage(decodePng(await readFile(framePath)), { name: 'edited-dashboard', goldenDir, diffDir, mode: 'compare' });
    expect(result.problem).toBeUndefined();
  }
  await expect(display).toHaveText('IDLE');

  // Offline: nothing tried to leave the computer.
  expect(browserBlocked).toEqual([]);
  expect(sockets?.blocked).toEqual([]);
  expect(resolver.lookups).toEqual([]);
  expect(await violations()).toEqual([]);
});
