import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { freePort, startServer, type Running } from './processes.js';

// The items of a list slot (`many`) in the inspector [PROPOSED, ADR-0025]: "Add" and "Remove",
// with undo, save and reload, on the production build that the built server serves with the strict
// CSP. The test uses the mock provider: the E2E tests never use the network.

let dataDir: string;
let port: number;
let server: Running | undefined;

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-list-slot-'));
  port = await freePort();
  server = await startServer({ dataDir, port });
});

test.afterEach(async () => {
  await server?.stop();
  server = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

const getJson = <T>(page: Page, path: string): Promise<T> => page.evaluate(async (path) => (await fetch(path)).json(), path);

test('a watchlist gets more quotes with "Add" and fewer with "Remove", with undo, save and reload', async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.goto(`http://localhost:${port}/`);
  await page.getByLabel('Name').fill('Watchlist');
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Watchlist' })).toBeVisible();
  const dashboardPath = page.url().replace(/.*\/dashboards\//, '/api/dashboards/');
  await page.getByLabel('Widget', { exact: true }).selectOption({ label: 'Watchlist' });
  await page.getByRole('button', { name: 'Add widget' }).click();

  const frame = page.getByTestId('widget-frame');
  const data = page.getByRole('region', { name: 'Data' });
  const status = page.getByRole('status', { name: 'Save status' });
  const add = data.getByRole('button', { name: 'Add quotes' });

  // A new watchlist has one quote. With the mock provider, the canvas shows its example data.
  await expect(data.getByRole('group', { name: 'quotes 1', exact: true })).toBeVisible();
  await data.getByRole('group', { name: 'quotes 1', exact: true }).getByLabel('Provider').selectOption('mock:market.quote');
  await expect(frame).toContainText('BTC');
  await expect(data).toContainText('1 of 8');

  // "Add" puts a second quote on the provider of the last one, with the example query.
  await add.click();
  const second = data.getByRole('group', { name: 'quotes 2', exact: true });
  await expect(second.getByLabel('Provider')).toHaveValue('mock:market.quote');
  await expect(second.getByLabel('symbol')).toHaveValue('BTC');
  await second.getByLabel('symbol').fill('ETH');
  await second.getByLabel('symbol').press('Enter');
  await expect(data).toContainText('2 of 8');
  // The example data names the asset of each query: one BTC row and one ETH row.
  await expect(frame.getByText('BTC', { exact: true })).toHaveCount(1);
  await expect(frame.getByText('ETH', { exact: true })).toHaveCount(1);

  // "Remove" takes out the first quote; undo brings it back.
  await data.getByRole('button', { name: 'Remove quotes 1' }).click();
  await expect(data).toContainText('1 of 8');
  await expect(data.getByRole('group', { name: 'quotes 1', exact: true }).getByLabel('symbol')).toHaveValue('ETH');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(data).toContainText('2 of 8');

  // Save: the server has the list of two quotes.
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(status).toHaveText('Saved');
  const saved = await getJson<{ widgets: { bindings: unknown }[] }>(page, dashboardPath);
  expect(saved.widgets[0]?.bindings).toEqual({
    quotes: [
      { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'USD' } },
      { providerId: 'mock:market.quote', query: { symbol: 'ETH', currency: 'USD' } },
    ],
  });

  // Reload: the inspector shows the two saved quotes.
  await page.reload();
  await frame.locator('.widget-move').click();
  await expect(page.getByRole('region', { name: 'Data' }).getByRole('group', { name: 'quotes 2', exact: true }).getByLabel('symbol')).toHaveValue('ETH');

  expect(await violations()).toEqual([]);
});
