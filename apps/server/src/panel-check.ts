import { createHatEAdapter } from '@magicdashboard/display/adapters';
import { registry } from '@magicdashboard/widgets';

import { createHostClock } from './clock/host-clock.js';
import { createDevelopmentTimeSync } from './clock/time-sync.js';
import { loadServerConfig } from './config/server-config.js';
import { PRODUCTION_LOCK_DIR, acquireSpiLock } from './lock/spi-lock.js';
import { runPanelCheck } from './panel-check/panel-check.js';
import { storeLastRefresh } from './panel-check/store-last-refresh.js';

// The entry of the HAT (E) panel check of card 3.2 (`node app/dist/panel-check.js [--fast]` in
// the release folder, docs/hardware/checklist.md item 4). The data folder and the environment
// come from the server config (the same as the server); the lock is the SPI lock of the server.
const config = await loadServerConfig({ env: process.env }).catch((error: unknown) => {
  process.stderr.write(`panel-check: ${error instanceof Error ? error.message : String(error)}\n`);
  return undefined;
});
if (config === undefined) process.exit(1);
const lockDir = config.environment === 'production' ? PRODUCTION_LOCK_DIR : config.dataDir;

// SIGINT (Ctrl+C) and SIGTERM do not stop this process while the helper drives the panel: the
// helper gets the signal of the terminal too, puts the panel to sleep and cuts PWR, and then this
// process saves the end of the refresh and exits. A stop here would close the stderr pipe of the
// helper and skip the record of the refresh.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => process.stderr.write(`panel-check: ${signal}: waiting until the panel sleeps and PWR is cut...\n`));
}

process.exitCode = await runPanelCheck({
  args: process.argv.slice(2),
  clock: createHostClock({ timeSync: createDevelopmentTimeSync() }),
  lock: () => acquireSpiLock({ dir: lockDir }),
  lastRefresh: storeLastRefresh({ dataDir: config.dataDir, widgets: registry }),
  // The interpreter: `--python`, else the `python` of the server config (the server uses the same
  // one). The refresh mode stays the `--fast` flag only: item 4 runs both modes.
  createAdapter: (args) => createHatEAdapter({ fast: args.fast, python: args.python ?? config.python }),
  out: (line) => process.stderr.write(`${line}\n`),
});
