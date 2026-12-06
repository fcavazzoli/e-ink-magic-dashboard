import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { providers } from '@magicdashboard/providers';
import { systemTimers } from '@magicdashboard/sdk/provider';
import { createHttpClient, createSystemResolver } from '@magicdashboard/server';
import { runRecordCli } from './record-cli.ts';

// Entry of `pnpm record <provider>` (card 1.36). The root script builds the server and its
// packages first. The `http` is `createHttpClient` of the server: HTTPS to the hosts of the
// manifest only, with no loopback option (the loopback client of card 1.17 is only for tests).
// Relative paths are resolved from INIT_CWD, as in `pnpm render`.

const silentLogger = { debug: () => {}, warn: () => {} };
const fromPnpmRecord = process.env['npm_lifecycle_event'] === 'record' && process.env['INIT_CWD'] !== undefined;

process.exitCode = await runRecordCli(process.argv.slice(2), {
  providers,
  makeClient: (provider, credential) =>
    createHttpClient({ manifest: provider.manifest, credential, resolver: createSystemResolver(), timers: systemTimers(), logger: silentLogger }),
  timers: systemTimers(),
  env: process.env,
  repoRoot: fileURLToPath(new URL('../../../', import.meta.url)),
  cwd: fromPnpmRecord ? (process.env['INIT_CWD'] as string) : process.cwd(),
  readFile: (file) => readFile(file, 'utf8'),
  writeFile: async (file, text) => {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  },
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
});
