import type { Timers } from '@magicdashboard/sdk/provider';

import { startSystemdWatchdog } from './system/systemd-watchdog.js';

// The entry of the server process (`node apps/server/dist/main.js`). The configuration comes from
// the environment variables and the config file (card 1.24); see `config/server-config.ts`.
//
// The systemd watchdog (card 2.2) starts first, before the modules of the server load: the load
// of the import graph is slow on the Pi 2, and systemd counts `WatchdogSec` from the start of the
// process. This file imports only the small watchdog module; `run.js` comes with `import()`.
// The timer stops after `runServer`, so the process can exit.
const timers: Timers = {
  after(ms, callback) {
    const handle = setTimeout(callback, ms);
    return () => clearTimeout(handle);
  },
};
const watchdog = startSystemdWatchdog({ env: process.env, pid: process.pid, timers, report: (line) => process.stderr.write(`${line}\n`) });
try {
  const { runServer } = await import('./run.js');
  process.exitCode = await runServer({
    env: process.env,
    onSignal: (signal, handler) => process.once(signal, handler),
    stderr: (line) => process.stderr.write(`${line}\n`),
  });
} finally {
  watchdog.stop();
}
