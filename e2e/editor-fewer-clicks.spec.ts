import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { freePort, startServer, type Running } from './processes.js';

// The shortcuts and the one-click actions of the editor [PROPOSED, ADR-0030], on the production
// build that the built server serves with the strict CSP.

let dataDir: string;
let port: number;
let server: Running | undefined;

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-clicks-'));
  port = await freePort();
  server = await startServer({ dataDir, port });
});

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await server?.stop();
  server = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

const getJson = <T>(page: Page, path: string): Promise<T> => page.evaluate(async (path) => (await fetch(path)).json(), path);

/** Only the example providers: the canvas draws each new widget with no network. */
async function onlyOfflineProviders(page: Page): Promise<void> {
  await page.route('**/api/providers', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { providers: { id: string }[] };
    await route.fulfill({ response, json: { providers: body.providers.filter((provider) => provider.id.startsWith('mock:') || provider.id === 'system') } });
  });
}

const layoutOf = async (page: Page, dashboardPath: string, index: number) =>
  (await getJson<{ widgets: { layout: { x: number; y: number } }[] }>(page, dashboardPath)).widgets[index]?.layout;

test('a new dashboard with no name, then the keyboard: duplicate, delete, move by one and five cells, save', async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await onlyOfflineProviders(page);
  await page.goto(`http://localhost:${port}/`);

  // One click makes a dashboard: an empty name field gives the name of its placeholder.
  const placeholder = await page.getByLabel('Name').getAttribute('placeholder');
  expect(placeholder).toMatch(/^Dashboard \d+$/);
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name: placeholder! })).toBeVisible();
  const dashboardPath = page.url().replace(/.*\/dashboards\//, '/api/dashboards/');

  await page.getByRole('button', { name: 'Add Asset price' }).click();
  const frames = page.getByTestId('widget-frame');
  await expect(frames).toHaveCount(1);
  const saveStatus = page.getByRole('status', { name: 'Save status' });

  // ⌘S / Ctrl+S saves; the browser does not open its own dialog.
  await page.keyboard.press('ControlOrMeta+s');
  await expect(saveStatus).toHaveText('Saved');
  expect(await layoutOf(page, dashboardPath, 0)).toMatchObject({ x: 0, y: 0 });

  // ⌘D / Ctrl+D makes a copy of the selected widget; Delete removes the selected copy.
  await page.keyboard.press('ControlOrMeta+d');
  await expect(frames).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(frames).toHaveCount(1);

  // The arrows move the selected widget by one cell, Shift and an arrow by 5 cells.
  await frames.first().locator('.widget-move').click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(saveStatus).toHaveText('Unsaved changes');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(saveStatus).toHaveText('Saved');
  expect(await layoutOf(page, dashboardPath, 0)).toMatchObject({ x: 20, y: 100 });

  // One undo for each key: the first undo gives back only the move of 5 cells.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(saveStatus).toHaveText('Saved');

  // The arrows do nothing while the focus is in a text field.
  await page.getByRole('complementary', { name: 'Selected widget' }).getByLabel('X (px)').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(saveStatus).toHaveText('Saved');
  expect(await violations()).toEqual([]);
});

test('rename the dashboard from its title, and go to its data from the toolbar of the widget', async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await onlyOfflineProviders(page);
  await page.goto(`http://localhost:${port}/`);
  await page.getByLabel('Name').fill('Draft');
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Draft' })).toBeVisible();
  const dashboardPath = page.url().replace(/.*\/dashboards\//, '/api/dashboards/');

  // A click on the title gives a text field; Escape keeps the old name, Enter the new one.
  await page.getByRole('button', { name: 'Draft', exact: true }).click();
  const field = page.getByLabel('Dashboard name');
  await field.fill('Not this');
  await field.press('Escape');
  await expect(page.getByRole('heading', { name: 'Draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Draft', exact: true }).click();
  await field.fill('Kitchen');
  await field.press('Enter');
  await expect(page.getByRole('heading', { name: 'Kitchen' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Saved');
  expect((await getJson<{ name: string }>(page, dashboardPath)).name).toBe('Kitchen');

  // "Data" in the toolbar of the selected widget puts the focus on the provider of the inspector.
  await page.getByRole('button', { name: 'Add Asset price' }).click();
  await page.getByRole('toolbar', { name: 'Asset price toolbar' }).getByRole('button', { name: 'Data' }).click();
  await expect(page.getByRole('region', { name: 'Data' }).getByLabel('Provider')).toBeFocused();
  expect(await violations()).toEqual([]);
});

test('"Show on panel" in the list and "Save and show" in the editor activate the dashboard in one click', async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await onlyOfflineProviders(page);
  await page.goto(`http://localhost:${port}/`);
  await page.getByLabel('Name').fill('First');
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'First' })).toBeVisible();
  await page.goto(`http://localhost:${port}/`);
  await page.getByLabel('Name').fill('Second');
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Second' })).toBeVisible();
  const secondId = page.url().replace(/.*\/dashboards\//, '');

  // The editor of a dashboard that is not on the panel: with unsaved changes, one click saves and activates it.
  await page.getByRole('button', { name: 'Add Asset price' }).click();
  await page.getByRole('button', { name: 'Save and show: Second' }).click();
  await expect(page.getByText('On the panel', { exact: true })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Saved');
  const afterSave = await getJson<{ activeDashboardId: string; dashboards: { id: string; widgets: unknown[] }[] }>(page, '/api/dashboards');
  expect(afterSave.activeDashboardId).toBe(secondId);
  expect(afterSave.dashboards.find((dashboard) => dashboard.id === secondId)?.widgets).toHaveLength(1);

  // The list: each dashboard that is not on the panel has "Show on panel".
  await page.goto(`http://localhost:${port}/`);
  const first = page.getByRole('listitem').filter({ hasText: 'First' });
  await expect(page.getByRole('listitem').filter({ hasText: 'Second' }).getByRole('button', { name: /^Show on panel/ })).toHaveCount(0);
  await first.getByRole('button', { name: 'Show on panel: First' }).click();
  await expect(page.getByTestId('active-dashboard')).toHaveText('First');
  await expect(first.getByRole('button', { name: /^Show on panel/ })).toHaveCount(0);
  expect(await violations()).toEqual([]);
});

test('a switch of the widget, such as "Show date" of the clock, is one click in its toolbar', async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await onlyOfflineProviders(page);
  await page.goto(`http://localhost:${port}/`);
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await page.getByRole('button', { name: 'Add Clock' }).click();
  const frame = page.getByTestId('widget-frame');
  const year = /20\d\d/;
  await expect(frame).toContainText(year);

  // The toggle hides the date on the canvas, and the inspector shows the same value.
  const toggle = page.getByRole('toolbar', { name: 'Clock toolbar' }).getByRole('button', { name: 'Show date' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(frame).not.toContainText(year);
  await expect(page.getByRole('complementary', { name: 'Selected widget' }).getByRole('checkbox', { name: 'Show date' })).not.toBeChecked();

  // One undo shows the date again.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(frame).toContainText(year);
  expect(await violations()).toEqual([]);
});
