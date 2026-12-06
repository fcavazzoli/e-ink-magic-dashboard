import { runMigrate } from './migrate/run-migrate.js';

// The migration step of `infra/update/update.sh` (card 1.41): `node app/dist/migrate.js
// [--print-paths]`. See `migrate/run-migrate.ts`.
process.exitCode = await runMigrate({
  argv: process.argv.slice(2),
  env: process.env,
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
});
