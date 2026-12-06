import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { recordCspViolations } from './csp.js';
import { freePort, startServer, startViteDev, type Running } from './processes.js';

// Card 1.28: in development, Vite serves the editor with HMR and forwards `/api` to the server.
// Its CSP allows Vite (the origin of the dev server, the nonce of the inline React refresh
// preamble and of the injected styles, `ws://` for HMR) [PROPOSED, ADR-0018].

let dataDir: string;
let server: Running | undefined;
let vite: Running | undefined;

test.afterEach(async () => {
  await vite?.stop();
  await server?.stop();
  vite = undefined;
  server = undefined;
  await rm(dataDir, { recursive: true, force: true });
});

test('the CSP of the dev server allows Vite and HMR, and the editor works through the proxy', async ({ page }) => {
  dataDir = await mkdtemp(join(tmpdir(), 'e2e-editor-dev-'));
  const apiPort = await freePort();
  const port = await freePort();
  server = await startServer({ dataDir, port: apiPort });
  vite = await startViteDev({ port, apiPort });
  const origin = `http://localhost:${port}`;

  const violations = await recordCspViolations(page);
  const hmrSocket = page.waitForEvent('websocket', (socket) => socket.url().startsWith(`ws://localhost:${port}`));
  const response = await page.goto(`${origin}/`);
  const csp = response?.headers()['content-security-policy'] ?? '';
  expect(csp).toMatch(new RegExp(`script-src 'self' ${origin} 'nonce-[A-Za-z0-9_-]+'`));
  expect(csp).toContain(`connect-src 'self' ws://localhost:${port}`);
  expect(csp).not.toContain('unsafe-inline');
  expect(csp).not.toContain('unsafe-eval');

  await hmrSocket;
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(page.getByTestId('active-dashboard')).toHaveText('Welcome');
  await expect(page.getByRole('status', { name: 'Connection to the device' })).toHaveText('Connected');
  expect(await violations()).toEqual([]);
});
