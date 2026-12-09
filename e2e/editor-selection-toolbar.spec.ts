import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { freePort, startServer, type Running } from './processes.js';

// The toolbar of the selected widget and the dock of the canvas [PROPOSED, ADR-0029], on the
// production build that the built server serves with the strict CSP.

let dataDir: string;
let port: number;
let server: Running | undefined;

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-selection-'));
  port = await freePort();
  server = await startServer({ dataDir, port });
});

test.afterEach(async ({ page }) => {
  // A request for the provider list can still run when the test ends.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await server?.stop();
  server = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

/** Only the example providers: the canvas draws each new widget with no network. */
async function onlyOfflineProviders(page: Page): Promise<void> {
  await page.route('**/api/providers', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { providers: { id: string }[] };
    await route.fulfill({ response, json: { providers: body.providers.filter((provider) => provider.id.startsWith('mock:') || provider.id === 'system') } });
  });
}

async function newDashboard(page: Page, name: string): Promise<void> {
  await page.goto(`http://localhost:${port}/`);
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

test('the toolbar of the selected widget changes its layout, duplicates it and deletes it, with undo', async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await onlyOfflineProviders(page);
  await newDashboard(page, 'Toolbar');

  // A widget from the dock: it is selected, and its toolbar shows above it.
  await page.getByRole('toolbar', { name: 'Canvas tools and widgets' }).getByRole('button', { name: 'Add Weather' }).click();
  const toolbar = page.getByRole('toolbar', { name: 'Weather toolbar' });
  await expect(toolbar).toBeVisible();
  const frames = page.getByTestId('widget-frame');
  const toolbarBox = await toolbar.boundingBox();
  const frameBox = await frames.first().boundingBox();
  expect(toolbarBox!.y + toolbarBox!.height).toBeLessThanOrEqual(frameBox!.y);

  // The layout menu shows a drawing of each layout; a click selects one, and the inspector shows it.
  await toolbar.getByRole('button', { name: /Layout/ }).click();
  const menu = toolbar.getByRole('radiogroup', { name: 'Layout' });
  await expect(menu.getByRole('radio')).toHaveCount(4);
  await menu.getByRole('radio', { name: 'Forecast' }).click();
  await expect(menu).toBeHidden();
  await expect(toolbar.getByRole('button', { name: /Layout/ })).toContainText('Forecast');
  const inspector = page.getByRole('complementary', { name: 'Selected widget' });
  await expect(inspector.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'Forecast' })).toBeChecked();

  // Duplicate: a copy with the same layout, selected; Delete removes the copy; undo brings it back.
  await toolbar.getByRole('button', { name: 'Duplicate' }).click();
  await expect(frames).toHaveCount(2);
  await expect(inspector.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'Forecast' })).toBeChecked();
  await toolbar.getByRole('button', { name: 'Delete' }).click();
  await expect(frames).toHaveCount(1);
  await expect(toolbar).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(frames).toHaveCount(2);

  expect(await violations()).toEqual([]);
});

test('the hand tool of the dock moves the view and never moves a widget', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await onlyOfflineProviders(page);
  await newDashboard(page, 'Hand');
  await page.getByRole('button', { name: 'Add Asset price' }).click();
  const frame = page.getByTestId('widget-frame');
  const before = await frame.getAttribute('style');

  // H selects the hand: the toolbar of the selection goes away, and a drag scrolls the canvas.
  await page.keyboard.press('h');
  await expect(page.getByRole('radio', { name: 'Hand' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('selection-toolbar')).toBeHidden();
  const view = page.getByTestId('pasteboard');
  const scroll = () => view.evaluate((element) => [element.scrollLeft, element.scrollTop]);
  const start = await scroll();
  const box = (await frame.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 200, box.y + box.height / 2 - 100, { steps: 10 });
  await page.mouse.up();
  expect(await scroll()).toEqual([start[0]! + 200, start[1]! + 100]);
  expect(await frame.getAttribute('style')).toBe(before);

  // V selects the select tool again: the toolbar of the selected widget comes back.
  await page.keyboard.press('v');
  await expect(page.getByTestId('selection-toolbar')).toBeVisible();
});
