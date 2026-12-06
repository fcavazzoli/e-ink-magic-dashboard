import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { registry } from '@magicdashboard/widgets';
import { runPreviewCli } from './preview-cli.ts';

// Entry of `pnpm preview <widget>` (card 1.36). The root script builds the packages first.
// Relative paths are resolved from INIT_CWD (the folder where the person typed it), as in `pnpm render`.
const fromPnpmPreview = process.env['npm_lifecycle_event'] === 'preview' && process.env['INIT_CWD'] !== undefined;
process.exitCode = await runPreviewCli(process.argv.slice(2), {
  registry,
  cwd: fromPnpmPreview ? (process.env['INIT_CWD'] as string) : process.cwd(),
  writeFile: async (file, bytes) => {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  },
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
});
