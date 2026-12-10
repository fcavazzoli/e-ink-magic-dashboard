import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { freePort, startServer, type Running } from './processes.js';

// Card 1.30: the configuration form and the query form of each slot, drawn by rjsf from the Zod
// schemas, on the production build that the built server serves with the strict CSP.

let dataDir: string;
let port: number;
let server: Running | undefined;

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-forms-'));
  port = await freePort();
  server = await startServer({ dataDir, port });
});

test.afterEach(async () => {
  await server?.stop();
  server = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

type SlotData = { status: string; slots: { quote: { status: string; observedAt?: string } } };

/** A request of the page to the API (same origin, so the `Host` and `Origin` checks pass). */
const api = <T>(page: Page, method: string, path: string): Promise<T> =>
  page.evaluate(
    async ({ method, path }) => {
      const init: RequestInit = method === 'GET' ? {} : { method, headers: { 'Content-Type': 'application/json' }, body: '{}' };
      return (await fetch(path, init)).json();
    },
    { method, path },
  );

/**
 * Hides the providers that use the network from `GET /api/providers`: with no real provider of
 * `market.quote`, a new widget binds to the mock (ADR-0018, row "Default binding"), so the test
 * shows the example data and needs no network.
 */
async function onlyOfflineProviders(page: Page): Promise<void> {
  await page.route('**/api/providers', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { providers: { id: string }[] };
    await route.fulfill({ response, json: { providers: body.providers.filter((provider) => provider.id.startsWith('mock:') || provider.id === 'system') } });
  });
}

test('edit the configuration and the query of a widget, with undo, errors, save and the new data on the server', async ({ page }) => {
  const violations = await recordCspViolations(page);
  await onlyOfflineProviders(page);
  await page.goto(`http://localhost:${port}/`);

  // A dashboard with price, saved as it is.
  await page.getByLabel('Name').fill('Forms');
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Forms' })).toBeVisible();
  const dashboardPath = page.url().replace(/.*\/dashboards\//, '/api/dashboards/');
  await page.getByRole('button', { name: 'Add Asset price' }).click();
  const status = page.getByRole('status', { name: 'Save status' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(status).toHaveText('Saved');

  // Select it: the forms show the values of the document, and the defaults that rjsf fills in
  // do not change the document.
  const frame = page.getByTestId('widget-frame');
  await frame.locator('.widget-move').click();
  const configForm = page.getByRole('region', { name: 'Configuration' });
  const dataForm = page.getByRole('region', { name: 'Data' });
  const changeWindow = configForm.getByRole('radiogroup', { name: 'Change window' });
  const currency = dataForm.getByLabel('currency');
  await expect(changeWindow.getByRole('radio', { name: '24h' })).toBeChecked();
  await expect(dataForm.getByLabel('symbol')).toHaveValue('BTC');
  await expect(currency).toHaveValue('USD');
  await expect(dataForm.getByLabel('Provider')).toHaveValue('mock:market.quote');
  await expect(status).toHaveText('Saved');

  // The slot is bound to the mock: activate the dashboard and wait for the data of its query.
  const saved = await api<{ widgets: { instanceId: string }[] }>(page, 'GET', dashboardPath);
  const instanceId = saved.widgets[0]!.instanceId;
  const dataPath = `/api/data/${instanceId}`;
  await api(page, 'POST', `${dashboardPath}/activate`);
  await expect.poll(async () => (await api<SlotData>(page, 'GET', dataPath)).slots?.quote.status).toBe('ok');
  const usdObservedAt = (await api<SlotData>(page, 'GET', dataPath)).slots.quote.observedAt;

  // A change of changeWindow changes the widget on the canvas at once.
  await expect(frame).toContainText('▼ -1.85%');
  // A short list of choices is a segmented control (radio buttons).
  await changeWindow.getByRole('radio', { name: '7d' }).check();
  await expect(frame).toContainText('▲ +6.3%');
  await expect(frame).toContainText('7d');
  await expect(status).toHaveText('Unsaved changes');

  // Undo and redo cover the form change, and the form shows the value of the document again.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(changeWindow.getByRole('radio', { name: '24h' })).toBeChecked();
  await expect(frame).toContainText('▼ -1.85%');
  await expect(status).toHaveText('Saved');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(changeWindow.getByRole('radio', { name: '7d' })).toBeChecked();
  await expect(frame).toContainText('▲ +6.3%');

  // The border is a picker with a preview of the widget for each style, not a field of the form;
  // a click on a preview changes the widget on the canvas, and undo covers it.
  const border = configForm.getByRole('radiogroup', { name: 'Border' });
  await expect(border.getByRole('radio')).toHaveCount(5);
  await expect(border.getByRole('radio', { name: 'Rule' })).toBeChecked();
  await expect(border.locator('.design-preview')).toHaveCount(5);
  const rounded = frame.locator('.widget-tile [style*="border-radius"]');
  await expect(rounded).toHaveCount(0);
  await border.getByRole('radio', { name: 'Rounded' }).check();
  await expect(border.getByRole('radio', { name: 'Rounded' })).toBeChecked();
  await expect(rounded).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(border.getByRole('radio', { name: 'Rule' })).toBeChecked();
  await expect(rounded).toHaveCount(0);
  await expect(changeWindow.getByRole('radio', { name: '7d' })).toBeChecked();

  // An invalid currency shows the error of the Zod schema; it does not go to the document, and
  // Save is disabled while the form shows it.
  await currency.fill('eu');
  await currency.press('Tab');
  await expect(dataForm).toContainText('must match pattern');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await expect(page.getByText('Correct the value in the form before you save.')).toBeVisible();
  // Undo goes back over the last change of the document (the changeWindow), not over the typed text.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(changeWindow.getByRole('radio', { name: '24h' })).toBeChecked();
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(changeWindow.getByRole('radio', { name: '7d' })).toBeChecked();
  // The server still has the saved values.
  const unchanged = await api<{ widgets: { config: unknown; bindings: unknown }[] }>(page, 'GET', dashboardPath);
  expect(unchanged.widgets[0]?.config).toEqual({ layout: 'simple', changeWindow: '24h', frame: 'rule' });
  expect(unchanged.widgets[0]?.bindings).toEqual({ quote: { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'USD' } } });

  // A valid currency: the error goes, and the value goes to the document when the user presses Enter.
  await currency.fill('EUR');
  await expect(dataForm).not.toContainText('must match pattern');
  await currency.press('Enter');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  await expect(page.getByText('Correct the value in the form before you save.')).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(currency).toHaveValue('USD');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(currency).toHaveValue('EUR');

  // An invalid text, then an undo and a redo of the query: the redo shows the value of the
  // document (EUR), not the invalid text again.
  await currency.fill('eu');
  await currency.press('Tab');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(currency).toHaveValue('USD');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(currency).toHaveValue('EUR');
  await expect(dataForm).not.toContainText('must match pattern');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();

  // Type a symbol and click Save at once (no Tab, no Enter): the field loses the focus when the
  // user presses the button, so its value goes to the document before the save.
  await dataForm.getByLabel('symbol').fill('ETH');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(status).toHaveText('Saved');
  const after = await api<{ widgets: { config: unknown; bindings: unknown }[] }>(page, 'GET', dashboardPath);
  expect(after.widgets[0]?.config).toEqual({ layout: 'simple', changeWindow: '7d', frame: 'rule' });
  expect(after.widgets[0]?.bindings).toEqual({ quote: { providerId: 'mock:market.quote', query: { symbol: 'ETH', currency: 'EUR' } } });

  // The slot requests the data of the new query: the snapshot key includes the query, so the
  // slot is `ok` again only after the scheduler requested the key of ETH/EUR (a new `observedAt`).
  // The mock gives the same example for each query, so the canvas looks the same.
  await expect
    .poll(async () => {
      const quote = (await api<SlotData>(page, 'GET', dataPath)).slots.quote;
      return quote.status === 'ok' && quote.observedAt !== usdObservedAt;
    })
    .toBe(true);

  // Reload: the forms show the saved values.
  await page.reload();
  await frame.locator('.widget-move').click();
  await expect(changeWindow.getByRole('radio', { name: '7d' })).toBeChecked();
  await expect(currency).toHaveValue('EUR');
  await expect(dataForm.getByLabel('symbol')).toHaveValue('ETH');
  await expect(frame).toContainText('▲ +6.3%');

  // Nothing in the flow broke the strict CSP (rjsf, the Zod validator, the forms).
  expect(await violations()).toEqual([]);
});

test('a widget with no configuration shows no configuration form', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await page.getByRole('region', { name: 'Dashboards' }).getByRole('link', { name: 'Welcome' }).click();
  await page.getByTestId('widget-frame').locator('.widget-move').click();
  await expect(page.getByRole('region', { name: 'Data' })).toContainText('device.info');
  await expect(page.getByRole('region', { name: 'Data' })).toContainText('This data has no query.');
  await expect(page.getByRole('region', { name: 'Configuration' })).toHaveCount(0);
});

test('a stored value without its defaults does not become a change when the user only visits the fields', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  // As the dashboard of `pnpm dev:server`: a config with no changeWindow and a query with no currency.
  const id = await page.evaluate(async () => {
    const body = {
      schemaVersion: 1,
      name: 'Short values',
      canvas: { width: 800, height: 480, background: 'bg' },
      widgets: [
        {
          widgetType: 'price',
          widgetVersion: 1,
          layout: { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
          config: {},
          bindings: { quote: { providerId: 'mock:market.quote', query: { symbol: 'BTC' } } },
        },
      ],
    };
    const response = await fetch('/api/dashboards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return ((await response.json()) as { id: string }).id;
  });
  await page.goto(`http://localhost:${port}/dashboards/${id}`);
  await page.getByTestId('widget-frame').locator('.widget-move').click();
  const dataForm = page.getByRole('region', { name: 'Data' });
  // The form shows the defaults of the schema.
  await expect(dataForm.getByLabel('currency')).toHaveValue('USD');
  await dataForm.getByLabel('symbol').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.getByRole('region', { name: 'Configuration' }).getByRole('radio', { name: '24h' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Saved');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();

  // An empty currency is the default (USD): the same query, so no change either.
  await dataForm.getByLabel('currency').fill('');
  await dataForm.getByLabel('currency').press('Tab');
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Saved');

  // Enter in a text field of a form with two text fields puts the value in the document at once,
  // while the field keeps the focus.
  await dataForm.getByLabel('currency').fill('EUR');
  await dataForm.getByLabel('currency').press('Enter');
  await expect(dataForm.getByLabel('currency')).toBeFocused();
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Unsaved changes');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
});
