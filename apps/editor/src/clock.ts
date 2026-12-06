import type { Ctx } from '@magicdashboard/types';

/**
 * The only place of the editor that reads the time of the machine (AGENTS.md rule 13; the lint
 * exempts this file only) [PROPOSED, ADR-0018, row "Editor render context"]. The canvas draws the
 * widgets with this render context: the time of the browser, rounded down to the minute as the
 * `Ctx` contract requires, and the locale and time zone of the browser. The device settings are
 * not in the API yet; the server preview (card 1.32) uses the settings of the device.
 */
export function browserRenderContext(): Ctx {
  const now = new Date();
  now.setSeconds(0, 0);
  const { locale, timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  return { now, locale, timeZone };
}
