import type { Page } from '@playwright/test';

/**
 * Records each `securitypolicyviolation` of the page from its first script, so a test can see
 * the violations of the load too. Call it before `page.goto`.
 */
export async function recordCspViolations(page: Page): Promise<() => Promise<{ directive: string; blockedURI: string }[]>> {
  await page.addInitScript(() => {
    const seen: { directive: string; blockedURI: string }[] = [];
    (window as unknown as { cspViolations: typeof seen }).cspViolations = seen;
    document.addEventListener('securitypolicyviolation', (event) => {
      seen.push({ directive: event.effectiveDirective, blockedURI: event.blockedURI });
    });
  });
  return () => page.evaluate(() => (window as unknown as { cspViolations: { directive: string; blockedURI: string }[] }).cspViolations);
}
