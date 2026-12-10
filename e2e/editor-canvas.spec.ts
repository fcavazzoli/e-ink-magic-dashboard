import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Locator, type Page } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { freePort, startServer, type Running } from './processes.js';

// Card 1.29: the dashboard list and the canvas of the editor, on the production build that the
// built server serves with the strict CSP.

let dataDir: string;
let port: number;
let server: Running | undefined;

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-canvas-'));
  port = await freePort();
  server = await startServer({ dataDir, port });
});

test.afterEach(async () => {
  await server?.stop();
  server = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

/** Drags `handle` by (dx, dy) with the mouse, in small steps as a person does. */
async function drag(page: Page, handle: Locator, dx: number, dy: number): Promise<void> {
  const box = await handle.boundingBox();
  if (box === null) throw new Error('the handle is not visible');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 10 });
  await page.mouse.up();
  // dnd-kit stops each click for 50 ms after a drop (the click of the drop itself must not
  // select or press anything). A person does not click again so fast: the test moves the fake
  // clock of the page past that time, with no real wait.
  await page.clock.runFor(100);
}

/** The layout fields of the selected widget, in px on the grid of 20 px cells (ADR-0024). */
const fields = (page: Page) => {
  const inspector = page.getByRole('complementary', { name: 'Selected widget' });
  return {
    x: inspector.getByLabel('X (px)', { exact: true }),
    y: inspector.getByLabel('Y (px)', { exact: true }),
    w: inspector.getByLabel('W (px)', { exact: true }),
    h: inspector.getByLabel('H (px)', { exact: true }),
  };
};

const expectLayout = async (page: Page, layout: { x: number; y: number; w: number; h: number }) => {
  const field = fields(page);
  await expect(field.x).toHaveValue(String(layout.x));
  await expect(field.y).toHaveValue(String(layout.y));
  await expect(field.w).toHaveValue(String(layout.w));
  await expect(field.h).toHaveValue(String(layout.h));
};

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

test('make a dashboard, add price, move and resize it on the grid, undo and redo, save and reload', async ({ page }) => {
  const violations = await recordCspViolations(page);
  // A fake clock that flows as the real one: `runFor` runs the timers of dnd-kit without a real sleep.
  await page.clock.install();
  await onlyOfflineProviders(page);
  await page.goto(`http://localhost:${port}/`);

  // Make a dashboard: the server gives its id, and the editor opens it.
  await page.getByLabel('Name').fill('Prices');
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Prices' })).toBeVisible();
  expect(page.url()).toMatch(/\/dashboards\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  // Add price: it shows the example data of the mock with no configuration.
  await page.getByRole('button', { name: 'Add Asset price' }).click();
  const frame = page.getByTestId('widget-frame');
  await expect(frame).toHaveCount(1);
  await expect(frame).toContainText('BTC');
  await expect(frame).toContainText('97,250.50');
  await expect(frame).toContainText('24h');
  await expectLayout(page, { x: 0, y: 0, w: 320, h: 160 });

  // The text uses the fonts of packages/fonts, loaded under the strict CSP.
  const fontsLoaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((face) => face.status === 'loaded').map((face) => `${face.family} ${face.weight}`).sort();
  });
  expect(fontsLoaded).toEqual(['Inter 400', 'Inter 700', 'inter-400 400', 'inter-700 700']);

  // Move it with the mouse: the box goes to the nearest cell (93, 57 px → 100, 60 px).
  const box = frame.locator('.widget-move');
  await drag(page, box, 93, 57);
  await expectLayout(page, { x: 100, y: 60, w: 320, h: 160 });
  // The pasteboard starts one panel width left and one panel height above the frame (ADR-0026).
  await expect(frame).toHaveCSS('left', '900px');

  // Undo reverses the move; redo repeats it. Then the keyboard shortcuts do the same.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expectLayout(page, { x: 0, y: 0, w: 320, h: 160 });
  await page.getByRole('button', { name: 'Redo' }).click();
  await expectLayout(page, { x: 100, y: 60, w: 320, h: 160 });
  await page.keyboard.press('ControlOrMeta+z');
  await expectLayout(page, { x: 0, y: 0, w: 320, h: 160 });
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expectLayout(page, { x: 100, y: 60, w: 320, h: 160 });

  // The keyboard moves it too (dnd-kit: Space picks up, an arrow moves one cell, Space drops).
  // dnd-kit adds its arrow-key listener in a timer after the pick-up: a person does not press
  // the next key so fast. The test runs that timer with the fake clock of the page.
  await box.focus();
  await page.keyboard.press('Space');
  await expect(page.getByText(/^Picked up draggable item/)).toBeAttached();
  await page.clock.runFor(100);
  await page.keyboard.press('ArrowRight');
  await expect(frame).toHaveCSS('left', '920px');
  await page.keyboard.press('Space');
  await expect(page.getByText(/was dropped\.$/)).toBeAttached();
  await expectLayout(page, { x: 120, y: 60, w: 320, h: 160 });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expectLayout(page, { x: 100, y: 60, w: 320, h: 160 });

  // Resize it with the bottom-right corner of the selected widget: whole cells (320 × 160 px + 80, 40 px).
  await drag(page, page.getByRole('button', { name: 'Resize Asset price from the bottom-right corner' }), 80, 40);
  await expectLayout(page, { x: 100, y: 60, w: 400, h: 200 });
  await expect(frame).toHaveCSS('width', '400px');
  await expect(frame).toHaveCSS('height', '200px');

  // Resize it with the left edge: the left edge moves and the right edge stays.
  await drag(page, page.getByRole('button', { name: 'Resize Asset price from the left edge' }), -40, 0);
  await expectLayout(page, { x: 60, y: 60, w: 440, h: 200 });

  // A typed value that the grid rounds back to the cell that the box has: the field shows the real value again.
  await fields(page).x.fill('63');
  await fields(page).x.press('Enter');
  await expectLayout(page, { x: 60, y: 60, w: 440, h: 200 });

  // Save.
  const status = page.getByRole('status', { name: 'Save status' });
  await expect(status).toHaveText('Unsaved changes');
  // While the server saves, the document cannot change: the controls that change it are disabled.
  let releaseSave = () => {};
  const saveHeld = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route('**/api/dashboards/*', async (route) => {
    if (route.request().method() === 'PUT') await saveHeld;
    await route.fallback();
  });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saving…' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Add Asset price' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await expect(fields(page).x).toBeDisabled();
  releaseSave();
  await expect(status).toHaveText('Saved');
  await expect(page.getByRole('button', { name: 'Add Asset price' })).toBeEnabled();
  await expect(fields(page).x).toBeEnabled();
  await page.unrouteAll();

  // Reload: the dashboard is unchanged.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Prices' })).toBeVisible();
  await expect(frame).toHaveCount(1);
  await expect(frame).toContainText('BTC');
  await frame.locator('.widget-move').click();
  await expectLayout(page, { x: 60, y: 60, w: 440, h: 200 });
  await expect(status).toHaveText('Saved');

  // The server saved the layout and gave the instance a UUID v4.
  const saved = await page.evaluate(async (path) => (await fetch(path)).json(), page.url().replace(/.*\/dashboards\//, '/api/dashboards/'));
  expect(saved.widgets).toHaveLength(1);
  expect(saved.widgets[0].instanceId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(saved.widgets[0].layout).toEqual({ x: 60, y: 60, w: 440, h: 200, zIndex: 0 });
  expect(saved.widgets[0].bindings).toEqual({ quote: { providerId: 'mock:market.quote', query: { symbol: 'BTC', currency: 'USD' } } });

  // A second widget goes to the first free place, and a drag over the first widget does nothing.
  await page.getByRole('button', { name: 'Add Asset price' }).click();
  await expect(frame).toHaveCount(2);
  // The first free place of 320 × 160 px is under the first widget (it covers x 60..500 of each row above).
  await expectLayout(page, { x: 0, y: 260, w: 320, h: 160 });
  await drag(page, frame.nth(1).locator('.widget-move'), 100, -200);
  await expectLayout(page, { x: 0, y: 260, w: 320, h: 160 });
  await expect(frame.nth(1)).toHaveCSS('top', '740px');

  // Nothing in the flow broke the strict CSP (inline styles of the widgets, fonts, Zod, dnd-kit).
  expect(await violations()).toEqual([]);
});

/** Drags the palette card of `name` so the pointer ends at (x, y) of the panel frame, in px. */
async function dropFromPalette(page: Page, name: string, x: number, y: number): Promise<void> {
  const frame = await page.getByTestId('panel-frame').boundingBox();
  const card = await page.getByRole('button', { name: `Add ${name}` }).boundingBox();
  if (frame === null || card === null) throw new Error('the frame or the card is not visible');
  await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
  await page.mouse.down();
  await page.mouse.move(frame.x + x, frame.y + y, { steps: 20 });
  await page.mouse.up();
  await page.clock.runFor(100);
}

test('drag widgets from the palette onto the panel and beside it: only the panel draws them, and a save keeps them', async ({ page }) => {
  // A window where the pasteboard shows space on each side of the frame (ADR-0026).
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.clock.install();
  await onlyOfflineProviders(page);
  await page.goto(`http://localhost:${port}/`);
  await page.getByLabel('Name').fill('Pasteboard');
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Pasteboard' })).toBeVisible();

  // The center of the new widget goes under the pointer, on the grid: 320 × 160 px around (180, 120).
  await dropFromPalette(page, 'Asset price', 180, 120);
  const frame = page.getByTestId('widget-frame');
  await expect(frame).toHaveCount(1);
  await expectLayout(page, { x: 20, y: 40, w: 320, h: 160 });
  await expect(frame).toHaveAttribute('data-on-panel', 'true');
  // The banner above the canvas gets its last line when the provider list arrives: wait for it,
  // so the frame does not move during the next drag.
  await expect(page.getByRole('note', { name: 'Example data' })).toContainText('No installed provider gives real data for it.');

  // Across the right edge of the frame, and fully below it: both are off the panel.
  await dropFromPalette(page, 'Clock', 800, 240);
  await expectLayout(page, { x: 640, y: 160, w: 320, h: 160 });
  await dropFromPalette(page, 'Weather', 400, 600);
  await expectLayout(page, { x: 240, y: 520, w: 320, h: 160 });
  await expect(frame).toHaveCount(3);
  await expect(page.getByTestId('off-panel')).toHaveCount(2);
  const layers = page.getByRole('complementary', { name: 'Layers' });
  await expect(layers.getByText('Off panel')).toHaveCount(2);

  // Save and reload: the layouts are the same.
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Saved');
  const path = page.url().replace(/.*\/dashboards\//, '/api/dashboards/');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Pasteboard' })).toBeVisible();
  await expect(page.getByTestId('off-panel')).toHaveCount(2);
  const saved = await page.evaluate(async (path) => (await fetch(path)).json(), path);
  expect(saved.widgets.map((widget: { widgetType: string; layout: object }) => [widget.widgetType, widget.layout])).toEqual([
    ['price', { x: 20, y: 40, w: 320, h: 160, zIndex: 0 }],
    ['clock', { x: 640, y: 160, w: 320, h: 160, zIndex: 1 }],
    ['weather', { x: 240, y: 520, w: 320, h: 160, zIndex: 2 }],
  ]);

  // Move the clock fully onto the panel, right of the price widget: it is on the panel again.
  await drag(page, frame.nth(1).locator('.widget-move'), -240, 0);
  await expectLayout(page, { x: 400, y: 160, w: 320, h: 160 });
  await expect(frame.nth(1)).toHaveAttribute('data-on-panel', 'true');
  await expect(page.getByTestId('off-panel')).toHaveCount(1);
});

test('the dashboard list shows each dashboard with a link to the editor', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  const list = page.getByRole('region', { name: 'Dashboards' });
  await expect(list.getByRole('link', { name: 'Welcome' })).toBeVisible();
  await expect(list).toContainText('active');
  await list.getByRole('link', { name: 'Welcome' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  await expect(page.getByTestId('widget-frame')).toHaveCount(1);
});

test('a dashboard is deleted from the list only after the user confirms it', async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.goto(`http://localhost:${port}/`);
  await page.getByLabel('Name').fill('Temporary');
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Temporary' })).toBeVisible();
  const path = page.url().replace(/.*\/dashboards\//, '/api/dashboards/');
  await page.getByRole('link', { name: 'Overview' }).click();
  const list = page.getByRole('region', { name: 'Dashboards' });
  await expect(list.getByRole('link', { name: 'Temporary' })).toBeVisible();

  // Cancel: nothing changes.
  await list.getByRole('button', { name: 'Delete Temporary' }).click();
  const question = list.getByRole('group', { name: 'Delete “Temporary”? You cannot undo this.' });
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toBeHidden();
  await expect(list.getByRole('link', { name: 'Temporary' })).toBeVisible();

  // Confirm: the server deletes it, and the list no longer shows it.
  await list.getByRole('button', { name: 'Delete Temporary' }).click();
  await question.getByRole('button', { name: 'Delete dashboard' }).click();
  await expect(list.getByRole('link', { name: 'Temporary' })).toHaveCount(0);
  expect(await page.evaluate(async (path) => (await fetch(path)).status, path)).toBe(404);
  await expect(list.getByRole('link', { name: 'Welcome' })).toBeVisible();
  expect(await violations()).toEqual([]);
});

test('the editor never starts from an old copy of a dashboard that changed on the server', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  const list = page.getByRole('region', { name: 'Dashboards' });
  await list.getByRole('link', { name: 'Welcome' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  const path = page.url().replace(/.*\/dashboards\//, '/api/dashboards/');

  // Back to the list in the app (the cache of the editor stays), then a different tab changes the dashboard.
  await page.getByRole('link', { name: 'Overview' }).click();
  const status = await page.evaluate(async (path) => {
    const current = await (await fetch(path)).json();
    // A smaller box at a different place (the Welcome widget fills the canvas).
    const widgets = current.widgets.map((instance: { layout: Record<string, number> }) => ({ ...instance, layout: { ...instance.layout, x: 80, y: 160, w: 400, h: 240 } }));
    const body = { schemaVersion: 1, name: 'Welcome again', canvas: current.canvas, widgets };
    return (await fetch(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;
  }, path);
  expect(status).toBe(200);
  await expect(list.getByRole('link', { name: 'Welcome again' })).toBeVisible();

  // The editor opens the dashboard as the server has it now.
  await list.getByRole('link', { name: 'Welcome again' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome again' })).toBeVisible();
  await page.getByTestId('widget-frame').locator('.widget-move').click();
  await expectLayout(page, { x: 80, y: 160, w: 400, h: 240 });
});

test('the editor asks before it leaves a dashboard with unsaved changes', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await page.getByRole('region', { name: 'Dashboards' }).getByRole('link', { name: 'Welcome' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome' })).toBeVisible();
  await page.getByTestId('widget-frame').locator('.widget-move').click();
  await fields(page).w.fill('640');
  await fields(page).w.press('Enter');
  await expect(page.getByRole('status', { name: 'Save status' })).toHaveText('Unsaved changes');

  // Stay: the editor keeps the change.
  const prompt = page.getByRole('alertdialog', { name: 'Unsaved changes' });
  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'Stay' }).click();
  await expect(prompt).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome' })).toBeVisible();
  await expect(fields(page).w).toHaveValue('640');

  // Leave: the change is lost, as the user chose.
  await page.getByRole('link', { name: 'Overview' }).click();
  await prompt.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
});
