import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { freePort, startServer, type Running } from './processes.js';

// Card 1.28: the built server serves the production build of the editor at `/`.

const STRICT_CSP = "default-src 'self'; img-src 'self' data: blob:; connect-src 'self'";

let dataDir: string;
let port: number;
let server: Running | undefined;

test.beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-editor-'));
  port = await freePort();
  // An empty store: the server makes the welcome dashboard (card 1.27) and activates it.
  server = await startServer({ dataDir, port });
});

test.afterEach(async () => {
  await server?.stop();
  server = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

test('the server serves the editor at / with the strict CSP, and the CSP blocks an inline script', async ({ page }) => {
  const violations = await recordCspViolations(page);
  const response = await page.goto(`http://localhost:${port}/`);
  expect(response?.status()).toBe(200);
  const csp = response?.headers()['content-security-policy'] ?? '';
  expect(csp.startsWith(STRICT_CSP)).toBe(true);
  expect(csp).not.toContain('unsafe-inline');

  // The editor runs under the CSP: its script and its style file load, and it reads the API.
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(page.getByTestId('active-dashboard')).toHaveText('Welcome');
  await expect(page.getByRole('status', { name: 'Connection to the device' })).toHaveText('Connected');
  expect(await violations()).toEqual([]);

  // An inline script (as an injection would add it) does not run, and the browser reports it.
  const ran = await page.evaluate(async () => {
    const script = document.createElement('script');
    script.textContent = 'window.inlineScriptRan = true;';
    document.body.append(script);
    await new Promise((resolve) => setTimeout(resolve, 100));
    return (window as unknown as { inlineScriptRan?: boolean }).inlineScriptRan === true;
  });
  expect(ran).toBe(false);
  await expect.poll(async () => (await violations()).map((violation) => violation.directive)).toEqual(['script-src-elem']);
  expect((await violations())[0]?.blockedURI).toBe('inline');
});

test('a route of the editor loads with a reload, and an API error shows to the user', async ({ page }) => {
  await page.goto(`http://localhost:${port}/dashboards/does-not-exist`);
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('The server returned an error (404)');
  await expect(alert).toContainText('no such dashboard');
  await expect(alert).toContainText('not_found');

  await page.goto(`http://localhost:${port}/dashboards/welcome`);
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
});

test('after a server restart, the SSE stream connects again and the editor requests again what changed', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(page.getByTestId('active-dashboard')).toHaveText('Welcome');
  const badge = page.getByRole('status', { name: 'Connection to the device' });
  await expect(badge).toHaveText('Connected');

  // Stop the server. While it is down, the data changes on disk: the editor cannot get an event
  // for it, so only a new request after the reconnection can show it.
  await server?.stop();
  await expect(badge).toHaveText('Reconnecting…');
  const file = join(dataDir, 'dashboards.json');
  const stored = JSON.parse(await readFile(file, 'utf8')) as { dashboards: { id: string; name: string }[] };
  for (const dashboard of stored.dashboards) if (dashboard.id === 'welcome') dashboard.name = 'Welcome after restart';
  await writeFile(file, `${JSON.stringify(stored, null, 2)}\n`);

  server = await startServer({ dataDir, port });
  // No reload of the page: the stream connects again by itself and the editor reads the new name.
  await expect(badge).toHaveText('Connected', { timeout: 45_000 });
  await expect(page.getByTestId('active-dashboard')).toHaveText('Welcome after restart');
});
