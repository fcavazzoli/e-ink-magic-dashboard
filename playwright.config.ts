import { defineConfig } from '@playwright/test';

// The browser E2E tests of the editor (card 1.28) [PROPOSED, ADR-0018, row "Editor E2E"]. They run
// with `pnpm e2e`, not in `pnpm turbo test`: they start the built server (and the Vite dev server)
// as processes on free ports (card 1.34: or the built server in the test process with a fake
// clock, `e2e/fake-clock-server.ts`), and they need the Chromium of `@playwright/test` 1.60.0 (revision
// 1223) in the Playwright cache. `pnpm e2e` never downloads a browser: `pnpm exec playwright
// install chromium` does, with the version of the lockfile.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  // Each test starts its own server processes: one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  forbidOnly: true,
  use: { browserName: 'chromium', headless: true, trace: 'off', bypassCSP: false },
});
