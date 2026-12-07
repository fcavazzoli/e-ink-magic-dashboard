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
// The child processes (the Python helper of the panel) must not ping or notify systemd for the
// server (sd_notify(3)): the watchdog read the variables, and they go out of the environment.
for (const name of ['NOTIFY_SOCKET', 'WATCHDOG_USEC', 'WATCHDOG_PID']) Reflect.deleteProperty(process.env, name);
try {
  const { runServer } = await import('./run.js');
  process.exitCode = await runServer({
    env: process.env,
    // `process.on`, not `process.once`: a second SIGTERM or SIGINT during the stop (which waits for
    // a refresh in progress, up to minutes) must not kill the process with the default action and
    // leave the panel awake. The handler runs one time; the next signals do nothing.
    onSignal: (signal, handler) => {
      let called = false;
      process.on(signal, () => {
        if (called) return;
        called = true;
        handler();
      });
    },
    stderr: (line) => process.stderr.write(`${line}\n`),
  });
} finally {
  watchdog.stop();
}
