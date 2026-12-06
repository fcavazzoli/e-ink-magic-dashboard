import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { dashboardSchema } from '@magicdashboard/types';

import { runServer } from './run.js';
import { FRAME_FILE } from './server.js';
import type { Store } from './store/repositories.js';

// Entry of `pnpm dev:server` (card 1.24, `node apps/server/dist/dev-main.js`): the server on the
// development machine (macOS), with the file profile, the development clock and the mock
// providers. The root script builds the server and its packages first.
//
// - The data folder is `MAGICDASHBOARD_DATA_DIR`, or the `dataDir` of the config file of
//   `MAGICDASHBOARD_CONFIG`, or `.dev-data/` in the repo root (not in git).
// - With an empty store, the example dashboard with mock data
//   (`apps/server/scripts/examples/price.json`) is saved first [PROPOSED, ADR-0018]. This is
//   only for development. The seed runs inside `createServer`, after the config check, the lock
//   and the migration, and before the welcome dashboard (card 1.27): the server makes the welcome
//   dashboard only if the store is still empty, so `pnpm dev:server` starts with the example.
//   When the last dashboard is deleted, the welcome dashboard comes (the seed runs only at start-up).
// - The PNG of each refresh is `<dataDir>/frame.png`. Stop with Ctrl+C (SIGINT) or SIGTERM.
// - The lines for the person go to stderr: stdout has only the NDJSON log lines.
// - The HTTP API (card 1.25) listens on `bindHost`:`port` (default http://127.0.0.1:8080, see
//   `MAGICDASHBOARD_BIND_HOST` and `MAGICDASHBOARD_PORT`); the line with its URL goes to stderr.

// This file runs from `apps/server/dist/`.
const serverRoot = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(serverRoot, '../..');
const nonEmpty = (value: string | undefined) => (value === undefined || value === '' ? undefined : value);
const explicitDataDir = nonEmpty(process.env['MAGICDASHBOARD_DATA_DIR']);
const configFile = nonEmpty(process.env['MAGICDASHBOARD_CONFIG']);
// With a config file and no variable, the `dataDir` of the file applies (the file must have one).
const dataDir = explicitDataDir ?? (configFile === undefined ? path.join(repoRoot, '.dev-data') : undefined);
const say = (line: string) => process.stderr.write(`${line}\n`);

const seed = async (store: Store): Promise<void> => {
  if (store.dashboards.list().length > 0) return;
  const example = dashboardSchema.parse(JSON.parse(await readFile(path.join(serverRoot, 'scripts', 'examples', 'price.json'), 'utf8')));
  await store.dashboards.put(example);
  say(`Saved the example dashboard "${example.id}".`);
};
say(`The frames go to ${dataDir === undefined ? `${FRAME_FILE} in the dataDir of ${configFile}` : path.join(dataDir, FRAME_FILE)}. Stop with Ctrl+C.`);

process.exitCode = await runServer({
  env: dataDir === undefined ? process.env : { ...process.env, MAGICDASHBOARD_DATA_DIR: dataDir },
  onSignal: (signal, handler) => process.once(signal, handler),
  stderr: say,
  server: { seed },
  onStarted: (server) => {
    const address = server.address();
    if (address !== null) say(`The API listens on http://${address.host.includes(':') ? `[${address.host}]` : address.host}:${address.port}/api (try /api/health).`);
  },
});
