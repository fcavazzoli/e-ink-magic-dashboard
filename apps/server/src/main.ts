import { runServer } from './run.js';

// The entry of the server process (`node apps/server/dist/main.js`). The configuration comes from
// the environment variables and the config file (card 1.24); see `config/server-config.ts`.
process.exitCode = await runServer({
  env: process.env,
  onSignal: (signal, handler) => process.once(signal, handler),
  stderr: (line) => process.stderr.write(`${line}\n`),
});
