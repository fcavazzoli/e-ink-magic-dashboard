// The golden images in the pinned container (cards 1.35 and 1.38) [PROPOSED, ADR-0018].
//
//   pnpm golden:update   makes `packages/widgets/src/<id>/__golden__/*.png` (the widgets) and
//                        `apps/server/__golden__/*.png` (the frame of the E2E test of card 1.38)
//                        again in the container
//   pnpm golden:check    compares the widgets and the frame with their golden images in the
//                        container; a failure writes the visual diff to `.golden-diff/<id>/` (a
//                        widget) or `.golden-diff/_frames/` (a frame) in the repo root
//
// The container is `node:22-bookworm-slim`, pinned by digest, on the platform `linux/amd64` (the
// usual CI runner; on an arm64 Mac, Docker runs it with emulation). The script copies the repo
// (without `node_modules`, `dist`, `.git` and the other local folders) into the container,
// installs with the lockfile, builds the widgets, the kit and the packages of the server (not the
// editor: the frame test needs no editor), and runs the golden tests of the widgets and of the
// server frame with `MAGICDASHBOARD_GOLDEN=update` or `compare`. It copies back only the golden
// files (update, only when both runs passed) or the diff folder (check). Docker must run on this
// computer, and the container needs the npm registry for the install (a Docker volume keeps the
// pnpm store between runs).

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** `node:22-bookworm-slim` (Node 22.23.5), the digest of the image index on 2026-12-06. */
export const GOLDEN_IMAGE = 'node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb';
/** One platform for each golden image, here and in a future CI. */
export const GOLDEN_PLATFORM = 'linux/amd64';
/** The Docker volume of the pnpm store of the container. */
const STORE_VOLUME = 'magicdashboard-golden-pnpm-store';

const modes = { update: 'update', check: 'compare' } as const;
const arg = process.argv[2];
if (arg !== 'update' && arg !== 'check') {
  console.error('usage: node tools/golden/run.ts update|check');
  process.exit(2);
}
const mode = modes[arg];
const repo = fileURLToPath(new URL('../../', import.meta.url));

const excluded = ['node_modules', 'dist', '.turbo', '.git', '.pnpm-store', 'test-results', 'playwright-report', '.dev-data', '.golden-diff', 'coverage', 'docs/research', 'artifacts'];

// Runs in the container. `set -e` stops at the first failure, except for the test runs, whose exit
// code the script keeps until the files are copied back.
const goldenFolders = 'packages/widgets/src/*/__golden__ apps/server/__golden__';
const script = [
  'set -e',
  'mkdir /work',
  `tar -C /repo ${excluded.map((name) => `--exclude=./${name} --exclude=${name}`).join(' ')} -cf - . | tar -C /work -xf -`,
  'cd /work',
  'corepack enable',
  'pnpm config set store-dir /pnpm-store',
  'pnpm install --frozen-lockfile --filter . --filter "@magicdashboard/widgets..." --filter "@magicdashboard/plugin-testing..." --filter "@magicdashboard/server..."',
  'pnpm exec turbo run build --filter="@magicdashboard/widgets..." --filter="@magicdashboard/plugin-testing..." --filter="@magicdashboard/server^..." --filter="!@magicdashboard/editor" --output-logs=errors-only',
  'owner=$(stat -c %u:%g /repo)',
  // Update: the files are made from nothing, so a case that no longer exists leaves no file. The
  // JSON files of the frame (the dashboards of the E2E test) stay.
  ...(mode === 'update' ? ['rm -rf packages/widgets/src/*/__golden__ && rm -f apps/server/__golden__/*.png'] : []),
  'set +e',
  `(cd packages/widgets && MAGICDASHBOARD_GOLDEN=${mode} pnpm exec vitest run -t "golden images")`,
  'status=$?',
  `(cd apps/server && MAGICDASHBOARD_GOLDEN=${mode} pnpm exec vitest run src/edited-frame.test.ts -t "golden images")`,
  'frames=$?',
  'if [ "$status" -eq 0 ]; then status=$frames; fi',
  'set -e',
  mode === 'update'
    ? // Only after runs that passed: a failed update leaves the files of the repo unchanged.
      // A run that made no file (for example a test filter that matched no test, which Vitest
      // can pass) also leaves the files of the repo unchanged.
      'if [ "$status" -eq 0 ] && ! ls packages/widgets/src/*/__golden__/*.png >/dev/null 2>&1; then echo "golden:update made no widget golden file: the files of the repo are unchanged" >&2; status=1; fi\n' +
        'if [ "$status" -eq 0 ] && ! ls apps/server/__golden__/*.png >/dev/null 2>&1; then echo "golden:update made no frame golden file: the files of the repo are unchanged" >&2; status=1; fi\n' +
        `if [ "$status" -eq 0 ]; then rm -rf /repo/packages/widgets/src/*/__golden__ && rm -f /repo/apps/server/__golden__/*.png && tar -cf - ${goldenFolders} | tar -C /repo -xf - && chown -R "$owner" /repo/packages/widgets/src/*/__golden__ /repo/apps/server/__golden__; fi`
    : 'rm -rf /repo/.golden-diff && if [ -d .golden-diff ]; then cp -r .golden-diff /repo/.golden-diff && chown -R "$owner" /repo/.golden-diff; fi',
  'exit $status',
].join('\n');

const result = spawnSync(
  'docker',
  [
    'run', '--rm', '--platform', GOLDEN_PLATFORM,
    '-v', `${repo}:/repo`,
    '-v', `${STORE_VOLUME}:/pnpm-store`,
    '-e', 'TURBO_TELEMETRY_DISABLED=1',
    '-e', 'COREPACK_ENABLE_DOWNLOAD_PROMPT=0',
    '-e', 'CI=1',
    GOLDEN_IMAGE,
    'sh', '-c', script,
  ],
  { stdio: 'inherit' },
);
if (result.error !== undefined) {
  console.error(`docker did not start: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
