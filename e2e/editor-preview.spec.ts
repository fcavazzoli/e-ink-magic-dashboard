import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { freePort, startServer, type Running } from './processes.js';

// Card 1.32: the server preview of the editor, on the production build that the built server
// serves with the strict CSP, with the 180 s policy of the HAT (E) (`simulateHatE`) [PROPOSED,
// ADR-0018, row "Editor server preview"].

let dataDir: string;
let port: number;
let server: Running | undefined;

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-preview-'));
  port = await freePort();
  server = await startServer({ dataDir, port, simulateHatE: true });
});

test.afterEach(async () => {
  await server?.stop();
  server = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

type DisplayState = { state: string; activeDashboardId: string | null; nextRefreshAt: string | null };

const getJson = <T>(page: Page, path: string): Promise<T> => page.evaluate(async (path) => (await fetch(path)).json(), path);

const postJson = (page: Page, path: string, body: unknown): Promise<number> =>
  page.evaluate(
    async ({ path, body }) => (await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status,
    { path, body },
  );

const frameBytes = () => readFile(join(dataDir, 'frame.png')).catch(() => null);

/** The size of the image that the preview shows, and its URL. */
const shownImage = (page: Page) =>
  page.getByRole('img', { name: 'Server preview of the dashboard' }).evaluate((image) => {
    const element = image as HTMLImageElement;
    return { src: element.src, width: element.naturalWidth, height: element.naturalHeight, complete: element.complete };
  });

/**
 * The polls of the display state ask once every 2 s: each request counts in the 60 requests per
 * minute of the API, together with the requests of the editor and of the previews.
 */
const displayPoll = { intervals: [2_000] };

test('the preview shows the server PNG of the unsaved dashboard and does not change the display or use the cooldown', async ({ page }) => {
  // The test timeout also counts the start of the server in `beforeEach`, and the boot refresh
  // comes after that start. So the test ends before the 180 s cooldown of the boot refresh ends,
  // and no refresh of the coordinator can change the display state or the frame during the test.
  test.setTimeout(120_000);
  const violations = await recordCspViolations(page);
  await page.goto(`http://localhost:${port}/`);

  // The boot refresh of the welcome dashboard writes the first frame. Then a forced refresh waits
  // for the 180 s cooldown of the HAT (E) policy: the coordinator stays in WAITING.
  await expect.poll(frameBytes, { timeout: 30_000 }).not.toBeNull();
  await expect.poll(async () => (await getJson<DisplayState>(page, '/api/display/state')).state, { timeout: 30_000, ...displayPoll }).toBe('IDLE');
  expect(await postJson(page, '/api/commands', { type: 'display.refresh' })).toBeLessThan(300);
  await expect.poll(async () => (await getJson<DisplayState>(page, '/api/display/state')).state, { timeout: 10_000, ...displayPoll }).toBe('WAITING');
  const displayBefore = await getJson<DisplayState>(page, '/api/display/state');
  expect(displayBefore.nextRefreshAt).not.toBeNull();
  const frameBefore = await frameBytes();

  // A new dashboard (not active) with a price widget that is not saved.
  await page.getByLabel('Name').fill('Unsaved board');
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Unsaved board' })).toBeVisible();
  const dashboardPath = page.url().replace(/.*\/dashboards\//, '/api/dashboards/');
  await page.getByLabel('Widget', { exact: true }).selectOption({ label: 'Asset price' });
  await page.getByRole('button', { name: 'Add widget' }).click();
  const preview = page.getByRole('region', { name: 'Server preview' });
  const button = preview.getByRole('button', { name: 'Preview on the server' });
  const status = preview.getByRole('status', { name: 'Preview status' });
  await expect(status).toHaveText('No preview yet.');

  // A currency typed just before the press on Preview is in the body: the field loses the focus first.
  const currency = page.getByRole('region', { name: 'Data' }).getByLabel('currency');
  await currency.fill('EUR');
  const sent = page.waitForRequest((request) => request.url().includes('/preview'));
  await button.click();
  const request = await sent;
  expect(new URL(request.url()).pathname + new URL(request.url()).search).toBe(`${dashboardPath}/preview?profile=file`);
  const body = request.postDataJSON() as { name: string; widgets: { widgetType: string; bindings: { quote: { query: Record<string, unknown> } } }[] };
  expect(body.name).toBe('Unsaved board');
  expect(body.widgets.map((widget) => widget.widgetType)).toEqual(['price']);
  expect(body.widgets[0]?.bindings.quote.query).toMatchObject({ currency: 'EUR' });
  await expect(status).toHaveText('The preview shows the dashboard as it is now.');
  await expect.poll(async () => (await shownImage(page)).complete).toBe(true);
  const first = await shownImage(page);
  expect(first.src).toMatch(/^blob:/);
  expect([first.width, first.height]).toEqual([800, 480]);

  // An edit marks the image as an earlier version; a new preview replaces it and revokes the old URL.
  await page.getByLabel('X (px)', { exact: true }).fill('160');
  await page.getByLabel('X (px)', { exact: true }).press('Enter');
  await expect(status).toHaveText('The dashboard or the profile changed after this preview. Request a new preview to see the changes.');
  await button.click();
  await expect(status).toHaveText('The preview shows the dashboard as it is now.');
  await expect.poll(async () => (await shownImage(page)).src).not.toBe(first.src);
  const second = await shownImage(page);
  expect([second.width, second.height]).toEqual([800, 480]);
  // `img-src blob:` allows the load (no CSP violation), so only a revoked URL fails.
  const loads = (url: string) =>
    page.evaluate(
      (url) =>
        new Promise<boolean>((resolve) => {
          const image = new Image();
          image.onload = () => resolve(true);
          image.onerror = () => resolve(false);
          image.src = url;
        }),
      url,
    );
  expect(await loads(second.src)).toBe(true);
  expect(await loads(first.src)).toBe(false);

  // The HAT (E) profile: the editor asks for the quantized preview of the same document.
  await preview.getByLabel('Profile').selectOption('hat-e');
  await expect(status).toHaveText('The dashboard or the profile changed after this preview. Request a new preview to see the changes.');
  const sentHatE = page.waitForRequest((request) => request.url().includes('/preview'));
  await button.click();
  const hatERequest = await sentHatE;
  expect(new URL(hatERequest.url()).search).toBe('?profile=hat-e');
  await expect(status).toHaveText('The preview shows the dashboard as it is now.');
  await expect.poll(async () => (await shownImage(page)).src).not.toBe(second.src);
  await expect.poll(async () => (await shownImage(page)).complete).toBe(true);
  expect([(await shownImage(page)).width, (await shownImage(page)).height]).toEqual([800, 480]);

  // An invalid value of a form: no preview (the value is not in the document).
  await currency.fill('eu');
  await expect(preview.getByText('Correct the value in the form before you request a preview.')).toBeVisible();
  await expect(button).toBeDisabled();
  await currency.fill('USD');
  await currency.press('Enter');
  await expect(button).toBeEnabled();

  // Nothing is saved, the display did not change, and the forced refresh still waits for the
  // same time: the previews did not use the cooldown or reset it.
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Unsaved changes');
  expect((await getJson<{ widgets: unknown[] }>(page, dashboardPath)).widgets).toEqual([]);
  expect(await getJson<DisplayState>(page, '/api/display/state')).toEqual(displayBefore);
  expect((await frameBytes())?.equals(frameBefore as Buffer)).toBe(true);
  expect(await violations()).toEqual([]);
});
