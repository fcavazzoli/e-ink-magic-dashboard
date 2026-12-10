import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { freePort, startServer, type Running } from './processes.js';

// Card 1.31: the provider selector of each slot, on the production build that the built server
// serves with the strict CSP. The list comes from `GET /api/providers` [PROPOSED, ADR-0018, row
// "Editor provider selector"].

let dataDir: string;
let port: number;
let server: Running | undefined;

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-providers-'));
  port = await freePort();
  server = await startServer({ dataDir, port });
});

test.afterEach(async () => {
  await server?.stop();
  server = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

const getJson = <T>(page: Page, path: string): Promise<T> => page.evaluate(async (path) => (await fetch(path)).json(), path);

/** The values of the options of a `select`, and which ones are disabled. */
const optionsOf = (page: Page, label: string) =>
  page
    .getByRole('region', { name: 'Data' })
    .getByLabel(label)
    .locator('option')
    .evaluateAll((options) => options.map((option) => ({ value: (option as HTMLOptionElement).value, disabled: (option as HTMLOptionElement).disabled })));

async function newDashboardWithPrice(page: Page, name: string): Promise<string> {
  await page.goto(`http://localhost:${port}/`);
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  const dashboardPath = page.url().replace(/.*\/dashboards\//, '/api/dashboards/');
  await page.getByRole('button', { name: 'Add Asset price' }).click();
  return dashboardPath;
}

test('select a provider for a slot: only the providers of its capability, with undo, save and reload', async ({ page }) => {
  const violations = await recordCspViolations(page);
  const dashboardPath = await newDashboardWithPrice(page, 'Providers');
  const frame = page.getByTestId('widget-frame');
  const provider = page.getByRole('region', { name: 'Data' }).getByLabel('Provider');
  const variants = page.getByRole('region', { name: 'Data' }).getByRole('radiogroup', { name: 'Example data' });
  const status = page.getByRole('status', { name: 'Save status' });

  // The price slot (market.quote) shows the real provider of card 2.8 and one "Example data"
  // option for its four mocks (their variants are radio buttons), and not
  // the providers of device.info. A new widget binds to the real provider that needs no
  // credential, so its query gives real data (ADR-0018, row "Default binding").
  const data = page.getByRole('region', { name: 'Data' });
  await expect(provider).toHaveValue('coinbase');
  await expect(provider.locator('option[value="coinbase"]')).toHaveText('Coinbase');
  await expect(data.getByRole('note')).toHaveCount(0);
  expect(await optionsOf(page, 'Provider')).toEqual([
    { value: 'coinbase', disabled: false },
    { value: 'yahoo-finance', disabled: false },
    { value: 'mock:market.quote', disabled: false },
  ]);
  await expect(provider.locator('option:checked')).toHaveText('Coinbase');
  await expect(variants).toHaveCount(0);

  // The full mock: the canvas shows its example data, and a note says that the mock does not
  // use the query and names the real provider.
  await provider.selectOption('mock:market.quote');
  await expect(provider.locator('option:checked')).toHaveText('Example data');
  await expect(variants.getByRole('radio', { name: 'Full' })).toBeChecked();
  await expect(data.getByRole('note')).toHaveText('Example data: the query has no effect. Select “Coinbase” for real data.');

  // Change the query, then the provider: the query stays, and the canvas shows the data of the new provider.
  const currency = data.getByLabel('currency');
  await currency.fill('EUR');
  await currency.press('Enter');
  await expect(frame).toContainText('▼ -1.85%');
  await variants.getByRole('radio', { name: 'Minimal' }).check();
  await expect(frame).toContainText('BTC');
  await expect(frame).not.toContainText('▼ -1.85%');
  await expect(currency).toHaveValue('EUR');
  await variants.getByRole('radio', { name: 'Error' }).check();
  await expect(frame).toContainText('Service error');

  // Undo and redo cover the provider change.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(variants.getByRole('radio', { name: 'Minimal' })).toBeChecked();
  await expect(frame).not.toContainText('Service error');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(variants.getByRole('radio', { name: 'Full' })).toBeChecked();
  await expect(frame).toContainText('▼ -1.85%');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(variants.getByRole('radio', { name: 'Minimal' })).toBeChecked();

  // Save: the server has the new provider with the same query.
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(status).toHaveText('Saved');
  const saved = await getJson<{ widgets: { bindings: unknown }[] }>(page, dashboardPath);
  expect(saved.widgets[0]?.bindings).toEqual({ quote: { providerId: 'mock:market.quote:minimal', query: { symbol: 'BTC', currency: 'EUR' } } });

  // Reload: the selector shows the saved provider.
  await page.reload();
  await frame.locator('.widget-move').click();
  await expect(variants.getByRole('radio', { name: 'Minimal' })).toBeChecked();
  await expect(frame).not.toContainText('▼ -1.85%');

  expect(await violations()).toEqual([]);
});

test('the device slot of the welcome dashboard shows the system provider and the mocks of device.info', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await page.getByRole('region', { name: 'Dashboards' }).getByRole('link', { name: 'Welcome' }).click();
  await page.getByTestId('widget-frame').locator('.widget-move').click();
  const provider = page.getByRole('region', { name: 'Data' }).getByLabel('Provider');
  await expect(provider).toHaveValue('system');
  // Only the list of `GET /api/providers` gives the label "System": while the list loads, the
  // fallback option of the current provider shows its id ("system").
  await expect(provider.locator('option[value="system"]')).toHaveText('System');
  expect(await optionsOf(page, 'Provider')).toEqual([
    { value: 'system', disabled: false },
    { value: 'mock:device.info', disabled: false },
  ]);
});

test('a provider with a mandatory credential shows as disabled, with the reason, while ADR-0006 is pending', async ({ page }) => {
  // No provider of today has a mandatory credential: the test adds one to the response of the
  // server, as a provider of packages/providers would show in it.
  await page.route('**/api/providers', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { providers: unknown[] };
    const withAuth = {
      id: 'bearer-example',
      name: { es: 'Bearer example', en: 'Bearer example' },
      auth: { kind: 'bearer', optional: false },
      hosts: ['api.example.com'],
      quota: {},
      capabilities: ['market.quote'],
      configSchema: {},
    };
    await route.fulfill({ response, json: { providers: [...body.providers, withAuth] } });
  });
  await newDashboardWithPrice(page, 'Credentials');
  const data = page.getByRole('region', { name: 'Data' });
  await expect(data.getByLabel('Provider').locator('option[value="bearer-example"]')).toHaveText('Bearer example (not available)');
  expect(await optionsOf(page, 'Provider')).toContainEqual({ value: 'bearer-example', disabled: true });
  await expect(data.getByText('Bearer example: Needs a sign-in token. Connections are not available yet (ADR-0006 is pending).')).toBeVisible();
  await expect(data.getByLabel('Provider')).toHaveValue('mock:market.quote');
});

test('a dashboard with example data: a chip in the list, a warning in the editor, and "Use real data and save" binds the real provider and saves', async ({ page }) => {
  const violations = await recordCspViolations(page);
  const dashboardPath = await newDashboardWithPrice(page, 'Old prices');
  const provider = page.getByRole('region', { name: 'Data' }).getByLabel('Provider');
  const warning = page.getByRole('note', { name: 'Example data' });
  await expect(warning).toHaveCount(0);

  // A dashboard that was saved with an example provider, as before the default binding changed.
  await provider.selectOption('mock:market.quote');
  await page.getByRole('region', { name: 'Data' }).getByRole('radiogroup', { name: 'Example data' }).getByRole('radio', { name: 'Minimal' }).check();
  await expect(warning).toContainText('1 widget shows example data, not real data.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Saved');

  await page.goto(`http://localhost:${port}/`);
  const row = page.getByRole('listitem').filter({ hasText: 'Old prices' });
  await expect(row.getByText('Example data')).toBeVisible();
  await row.getByRole('link', { name: 'Old prices' }).click();

  await expect(warning).toBeVisible();
  // One click binds the real provider and saves.
  await warning.getByRole('button', { name: 'Use real data and save' }).click();
  await expect(warning).toHaveCount(0);
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Saved');

  const saved = await getJson<{ widgets: { bindings: Record<string, { providerId: string }> }[] }>(page, dashboardPath);
  expect(saved.widgets.map((instance) => instance.bindings['quote']?.providerId)).toEqual(['coinbase']);
  await page.goto(`http://localhost:${port}/`);
  await expect(page.getByRole('listitem').filter({ hasText: 'Old prices' }).getByText('Example data')).toHaveCount(0);
  expect(await violations()).toEqual([]);
});
