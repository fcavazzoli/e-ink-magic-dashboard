import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { freePort, startServer, type Running } from './processes.js';

// Card 1.33: the data states on the canvas, from `GET /api/dashboards/:id/data` [PROPOSED,
// ADR-0018, row "Editor data states"], on the production build that the built server serves
// with the strict CSP.

let dataDir: string;
let port: number;
let server: Running | undefined;

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-data-states-'));
  port = await freePort();
  server = await startServer({ dataDir, port });
});

test.afterEach(async () => {
  await server?.stop();
  server = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

/** A request of the page to the API (same origin, so the `Host` and `Origin` checks pass). */
const api = <T>(page: Page, method: string, path: string, body: unknown = {}): Promise<T> =>
  page.evaluate(
    async ({ method, path, body }) => {
      const init: RequestInit = method === 'GET' ? {} : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
      return (await fetch(path, init)).json();
    },
    { method, path, body },
  );

const price = (providerId: string | null, x: number) => ({
  widgetType: 'price',
  widgetVersion: 1,
  layout: { x, y: 0, w: 200, h: 160, zIndex: 0 },
  config: {},
  bindings: { quote: providerId === null ? null : { providerId, query: { symbol: 'BTC' } } },
});

/** Makes a saved dashboard with four price widgets: the full mock, the error mock, the slow mock and no binding. */
async function savedDashboard(page: Page): Promise<string> {
  await page.goto(`http://localhost:${port}/`);
  const created = await api<{ id: string }>(page, 'POST', '/api/dashboards', {
    name: 'States',
    canvas: { width: 800, height: 480, background: 'bg' },
    widgets: [price('mock:market.quote', 0), price('mock:market.quote:error', 200), price('mock:market.quote:slow', 400), price(null, 600)],
  });
  return created.id;
}

const frames = (page: Page) => page.getByTestId('widget-frame');

test('each data state shows differently with its reason', async ({ page }) => {
  const violations = await recordCspViolations(page);
  const dataRequests: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/data/') || pathname.endsWith('/data')) dataRequests.push(pathname);
  });
  const id = await savedDashboard(page);
  await page.goto(`http://localhost:${port}/dashboards/${id}`);
  // A mark in the page: a reload removes it.
  await page.evaluate(() => ((window as unknown as { mark: string }).mark = 'no reload'));

  // Not active: the server requests nothing for this dashboard, so the canvas shows the local
  // states of the mocks, and the inspector says why.
  const [full, failing, slow, unbound] = [frames(page).nth(0), frames(page).nth(1), frames(page).nth(2), frames(page).nth(3)];
  await expect(full).toHaveAttribute('data-data-state', 'ok');
  await expect(full).toContainText('$97,250.50');
  await expect(slow).toHaveAttribute('data-data-state', 'loading');
  await expect(unbound).toHaveAttribute('data-data-state', 'unbound');
  await expect(unbound.getByTestId('data-state')).toHaveText('Unbound');
  await expect(unbound).toContainText('No data source');
  await full.locator('.widget-move').click();
  const fullState = page.getByRole('group', { name: 'Data state of quote' });
  await expect(fullState).toHaveAttribute('data-source', 'inactive');
  await expect(fullState).toContainText('This dashboard is not active');

  // Activate it: the scheduler requests its keys. The error comes from the server with its code.
  await api(page, 'POST', `/api/dashboards/${id}/activate`);
  await failing.locator('.widget-move').click();
  const failingState = page.getByRole('group', { name: 'Data state of quote' });
  await expect(failingState).toHaveAttribute('data-source', 'server');
  await expect(failingState).toContainText('Error · upstream');
  await expect(failing).toHaveAttribute('data-data-state', 'error');
  await expect(failing.getByTestId('data-state')).toHaveText('Error · upstream');
  await expect(failing).toContainText('Service error');

  // The slow mock answers after 5 s, and the state updates without a reload.
  await slow.locator('.widget-move').click();
  const slowState = page.getByRole('group', { name: 'Data state of quote' });
  await expect(slowState).toHaveAttribute('data-source', 'server');
  await expect(slow).toHaveAttribute('data-data-state', 'ok', { timeout: 20_000 });
  await expect(slow).toContainText('$97,250.50');
  await expect(slow.getByTestId('data-state')).toHaveCount(0);
  await expect(full).toHaveAttribute('data-data-state', 'ok');
  expect(await page.evaluate(() => (window as unknown as { mark?: string }).mark)).toBe('no reload');

  // One request for all the widgets of the dashboard, never one for each widget.
  expect(dataRequests.filter((path) => path.startsWith('/api/data/'))).toEqual([]);
  expect(dataRequests.length).toBeGreaterThan(0);
  expect(await violations()).toEqual([]);
});

test('when snapshot.updated arrives through SSE, the state updates without a reload', async ({ page }) => {
  // Dashboard B is not active and has the same binding as the active dashboard A (one snapshot
  // key). The editor of B never requests its data again by itself (it waits for nothing on a
  // dashboard that is not active), so only the SSE message can change the state on its canvas.
  await page.goto(`http://localhost:${port}/`);
  const board = (name: string) => ({ name, canvas: { width: 800, height: 480, background: 'bg' }, widgets: [price('mock:market.quote:slow', 0)] });
  const a = await api<{ id: string }>(page, 'POST', '/api/dashboards', board('A'));
  const b = await api<{ id: string }>(page, 'POST', '/api/dashboards', board('B'));
  await page.goto(`http://localhost:${port}/dashboards/${b.id}`);
  await page.evaluate(() => ((window as unknown as { mark: string }).mark = 'no reload'));
  const frame = frames(page).nth(0);
  await frame.locator('.widget-move').click();
  const state = page.getByRole('group', { name: 'Data state of quote' });
  await expect(state).toHaveAttribute('data-source', 'inactive');
  await expect(frame).toHaveAttribute('data-data-state', 'loading');

  await api(page, 'POST', `/api/dashboards/${a.id}/activate`);
  // The slow mock answers after 5 s; the snapshot is shared, so B gets its state from the server.
  await expect(state).toHaveAttribute('data-source', 'server', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-data-state', 'ok');
  await expect(frame).toContainText('$97,250.50');
  expect(await page.evaluate(() => (window as unknown as { mark?: string }).mark)).toBe('no reload');
});

test('a stale slot keeps its data and the editor tells the code of lastError', async ({ page }) => {
  const id = await savedDashboard(page);
  await api(page, 'POST', `/api/dashboards/${id}/activate`);
  await expect.poll(async () => (await api<{ instances: { slots: { quote: { status: string } } }[] }>(page, 'GET', `/api/dashboards/${id}/data`)).instances[0]?.slots.quote.status).toBe('ok');
  // A stale state needs a value older than 15 min or a failure after a success: the test makes
  // the `ok` answer of the server stale, as the server makes it (`toSlotState`). The fake-clock
  // server test makes it for real (`apps/server/src/api/api.test.ts`).
  await page.route(`**/api/dashboards/${id}/data`, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { instances: { slots: { quote: Record<string, unknown> } }[] };
    const quote = body.instances[0]!.slots.quote;
    body.instances[0]!.slots.quote = { ...quote, status: 'stale', observedAt: '2026-12-06T08:00:00.000Z', lastError: { code: 'timeout', message: 'The provider did not answer in time.' } };
    await route.fulfill({ response, json: body });
  });
  await page.goto(`http://localhost:${port}/dashboards/${id}`);
  const stale = frames(page).nth(0);
  await expect(stale).toHaveAttribute('data-data-state', 'stale');
  await expect(stale.getByTestId('data-state')).toHaveText('Stale · timeout');
  await expect(stale).toContainText('Stale ·');
  await stale.locator('.widget-move').click();
  await expect(page.getByRole('group', { name: 'Data state of quote' })).toContainText('Stale · timeout (the last request failed: The provider did not answer in time.)');
});

test('an unsaved binding shows the local state with a hint to save; the welcome dashboard shows the data of the system provider', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await page.getByRole('region', { name: 'Dashboards' }).getByRole('link', { name: 'Welcome' }).click();
  const device = frames(page).nth(0);
  // Card 1.29 showed loading forever here: the canvas now has the state of the server.
  await expect(device).toHaveAttribute('data-data-state', 'ok');
  await expect(device).not.toContainText('Loading…');
  await device.locator('.widget-move').click();
  await expect(page.getByRole('group', { name: 'Data state of device' })).toHaveAttribute('data-source', 'server');

  await page.getByRole('region', { name: 'Data' }).getByLabel('Provider').selectOption('mock:device.info');
  await page.getByRole('region', { name: 'Data' }).getByRole('radiogroup', { name: 'Example data' }).getByRole('radio', { name: 'Error' }).check();
  const state = page.getByRole('group', { name: 'Data state of device' });
  await expect(state).toHaveAttribute('data-source', 'unsaved');
  await expect(state).toContainText('Not saved');
  await expect(device).toHaveAttribute('data-data-state', 'error');
});

test('after a save, the canvas gets the state of the server also when the SSE stream misses the message', async ({ page }) => {
  // On a slow Pi the SSE stream can connect after a save: the editor then missed
  // `dashboard.changed`, kept the answer of the old bindings and showed "Loading…" until a
  // reload. Here the stream never connects, so only the editor itself can request the data again.
  await page.route('**/api/events', (route) => route.abort());
  const id = await savedDashboard(page);
  await api(page, 'POST', `/api/dashboards/${id}/activate`);
  await page.goto(`http://localhost:${port}/dashboards/${id}`);
  await page.evaluate(() => ((window as unknown as { mark: string }).mark = 'no reload'));
  const full = frames(page).nth(0);
  await expect(full).toHaveAttribute('data-data-state', 'ok');

  // A binding that the canvas cannot draw locally: "Loading…" until the server has its data.
  await full.locator('.widget-move').click();
  await page.getByRole('region', { name: 'Data' }).getByRole('radiogroup', { name: 'Example data' }).getByRole('radio', { name: 'Slow' }).check();
  await expect(full).toHaveAttribute('data-data-state', 'loading');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Saved');

  // The slow mock answers after 5 s; the editor requests again while the server has `loading`.
  const state = page.getByRole('group', { name: 'Data state of quote' });
  await expect(state).toHaveAttribute('data-source', 'server');
  await expect(full).toHaveAttribute('data-data-state', 'ok', { timeout: 20_000 });
  await expect(full).toContainText('$97,250.50');
  expect(await page.evaluate(() => (window as unknown as { mark?: string }).mark)).toBe('no reload');
});
