import { runRenderCli } from './render-cli.ts';

// Entry of `pnpm render` (card 1.13). Node 22 runs this file with its type stripping; the
// root script builds the workspace packages first. pnpm runs a root script in the repo root,
// so the paths of the user are resolved from INIT_CWD (the folder where the user typed it).
// A child process inherits INIT_CWD from any pnpm process: it is used only when the
// `render` script of pnpm runs this file, else the paths are resolved from the process folder.
const fromPnpmRender = process.env['npm_lifecycle_event'] === 'render' && process.env['INIT_CWD'] !== undefined;
process.exitCode = await runRenderCli(process.argv.slice(2), {
  cwd: fromPnpmRender ? (process.env['INIT_CWD'] as string) : process.cwd(),
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
});
