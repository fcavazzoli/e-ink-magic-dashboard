// The armv7 artifact of card 1.39 [PROPOSED, ADR-0018, rows "armv7 artifact" and "armv7 artifact check"].
//
//   pnpm artifact:armv7         removes the `dist` folders and builds the server and the editor on
//                               this computer (`dist` is the same on each platform), copies only
//                               the tracked files and the `dist` folders into the armv7 container
//                               of `infra/armv7/` (QEMU), and installs the production dependencies
//                               of the server there, so the armv7 native binaries come in. Adds
//                               `infra/update/update.sh`, the systemd unit (card 1.41) and the
//                               journald drop-in (card 2.2). Writes
//                               `artifacts/magicdashboard-<version>-armv7.tar.gz` and its `.sha256`.
//   pnpm artifact:armv7:check   starts an artifact (default: the newest in `artifacts/`) in a new
//                               runtime container (Debian + Node only, as on the Pi), as an
//                               unprivileged user, and checks `GET /api/health`, `/` (the editor
//                               and its CSP), one editor asset and the native rasterizer.
//
// Docker must run on this computer (`docker run --platform linux/arm/v7` with emulation). The
// build container needs the npm registry; a Docker volume keeps the pnpm store between runs.
// These commands are not part of `pnpm turbo test`: they need Docker and they are slow.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EDITOR_CSP } from '../../apps/server/src/api/editor-files.ts';
import { artifactVersion, stagePaths } from './stage.ts';

const PLATFORM = 'linux/arm/v7';
const BUILD_IMAGE = 'magicdashboard-armv7-build:local';
const RUNTIME_IMAGE = 'magicdashboard-armv7-runtime:local';
/** The Docker volume of the pnpm store of the build container. */
const STORE_VOLUME = 'magicdashboard-armv7-pnpm-store';
/** The unprivileged user of the check (the server never runs as root, as on the Pi). */
const RUN_UID = 1000;
/** The time that the server has to answer `GET /api/health` with 200 under emulation. */
const START_TIMEOUT_MS = 180_000;
/** The longest time of one health request, and of each request after the health check. */
const HEALTH_REQUEST_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;

const repo = fileURLToPath(new URL('../../', import.meta.url));
const recipeDir = join(repo, 'infra/armv7');
const outDir = join(repo, 'artifacts');

// A failure throws, so the `finally` of the check prints the logs and removes the container.
const fail = (message: string): never => {
  throw new Error(message);
};

const run = (command: string, args: string[], options: { capture?: boolean; input?: string; cwd?: string } = {}): string => {
  const stdin = options.input === undefined ? 'ignore' : 'pipe';
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: [stdin, options.capture === true ? 'pipe' : 'inherit', 'inherit'],
    ...(options.input === undefined ? {} : { input: options.input }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error !== undefined) fail(`${command} did not start: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args.slice(0, 2).join(' ')} failed with exit code ${String(result.status)}`);
  return (result.stdout ?? '').trim();
};

const buildImage = (target: 'build' | 'runtime', tag: string): void => {
  run('docker', ['build', '--platform', PLATFORM, '--target', target, '--tag', tag, '--quiet', recipeDir], { capture: true });
};

/**
 * Removes the `dist` folder of each workspace package, then builds the server and its workspace
 * dependencies (the editor too) with `--force`: neither `tsc` nor a turbo cache restore removes an
 * old output, so a module whose source was removed or renamed stays in `dist` without this.
 */
const buildOnHost = (): void => {
  for (const root of ['apps', 'packages']) {
    for (const entry of readdirSync(join(repo, root), { withFileTypes: true })) {
      if (entry.isDirectory()) rmSync(join(repo, root, entry.name, 'dist'), { recursive: true, force: true });
    }
  }
  run('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@magicdashboard/server...', '--force', '--output-logs=errors-only'], { cwd: repo });
};

function build(): void {
  console.error('artifact:armv7: clean build on the host');
  buildOnHost();
  for (const file of ['apps/server/dist/main.js', 'apps/server/dist/migrate.js', 'apps/server/dist/panel-check.js', 'apps/editor/dist/index.html', 'packages/renderer/dist/resvg/index.js']) {
    if (!existsSync(join(repo, file))) fail(`${file} is missing after the build`);
  }
  const version = artifactVersion(repo);
  const name = `magicdashboard-${version}-armv7`;
  const nodeVersion = readFileSync(join(repo, '.nvmrc'), 'utf8').trim();
  const manifest = JSON.stringify(
    {
      name: 'magicdashboard',
      version,
      commit: run('git', ['-C', repo, 'rev-parse', 'HEAD'], { capture: true }),
      platform: PLATFORM,
      node: nodeVersion,
      start: 'node app/dist/main.js',
      migrate: 'node app/dist/migrate.js',
      update: 'infra/update/update.sh',
    },
    null,
    2,
  );

  console.error(`artifact:armv7: build image (${PLATFORM})`);
  buildImage('build', BUILD_IMAGE);

  // Runs in the build container. The artifact is staged and packed in the container: only the
  // tarball and its checksum go to the host folder. Standard input is the NUL-separated list of
  // `stagePaths`: only these files go into /work. On a failure, the trap removes the `.partial`
  // file; at the end, the output files get the owner of the host user (Docker Engine on Linux
  // writes them as root).
  const script = [
    'set -eu',
    `trap 'rm -f "/out/${name}.tar.gz.partial"' EXIT`,
    'mkdir /work /stage',
    'tar -C /repo --null --files-from=- -cf - | tar -C /work -xf -',
    'cd /work',
    'pnpm config set store-dir /pnpm-store',
    `stage=/stage/${name}`,
    'mkdir "$stage"',
    // Production dependencies of the server only, from the lockfile. Install scripts obey
    // `allowBuilds` of pnpm-workspace.yaml ({}): a dependency that needs one stops the install.
    'pnpm deploy --filter @magicdashboard/server --prod --frozen-lockfile "$stage/app"',
    // Test data does not go to the Pi. The `src` folders stay: the widget assets are read from them.
    'find "$stage/app" -type d -name __golden__ -prune -exec rm -rf {} +',
    'find "$stage/app" -type f \\( -name "*.test.ts" -o -name "*.test.tsx" \\) -delete',
    'test -n "$(find "$stage/app/node_modules/.pnpm" -maxdepth 1 -name "@resvg+resvg-js-linux-arm-gnueabihf@*")" || { echo "the armv7 binary of @resvg/resvg-js is missing" >&2; exit 1; }',
    // The installation files of cards 1.41 and 2.2: update.sh, the systemd unit and the journald
    // drop-in go with each release.
    'mkdir "$stage/infra"',
    'cp -R /work/infra/systemd /work/infra/journald /work/infra/update "$stage/infra/"',
    'chmod 0755 "$stage/infra/update/update.sh"',
    'printf "%s\\n" "$MANIFEST" > "$stage/MANIFEST.json"',
    'cd /stage',
    `tar --sort=name --owner=0 --group=0 --numeric-owner -czf "/out/${name}.tar.gz.partial" "${name}"`,
    'cd /out',
    `mv "${name}.tar.gz.partial" "${name}.tar.gz"`,
    `sha256sum "${name}.tar.gz" > "${name}.tar.gz.sha256"`,
    `chown "$HOST_UID:$HOST_GID" "${name}.tar.gz" "${name}.tar.gz.sha256"`,
  ].join('\n');

  console.error(`artifact:armv7: install the production dependencies in the container and pack ${name}.tar.gz`);
  run('mkdir', ['-p', outDir]);
  run('docker', [
    // `--init`: the shell is not PID 1, so Ctrl+C (forwarded by `docker run`) stops it.
    'run', '--rm', '--init', '--interactive', '--platform', PLATFORM,
    '-v', `${repo}:/repo:ro`,
    '-v', `${outDir}:/out`,
    '-v', `${STORE_VOLUME}:/pnpm-store`,
    '-e', 'CI=1',
    '-e', `MANIFEST=${manifest}`,
    '-e', `HOST_UID=${String(process.getuid?.() ?? 0)}`,
    '-e', `HOST_GID=${String(process.getgid?.() ?? 0)}`,
    BUILD_IMAGE,
    'sh', '-c', script,
  ], { input: `${stagePaths(repo).join('\0')}\0` });
  const tarball = join(outDir, `${name}.tar.gz`);
  console.log(`${tarball} (${(statSync(tarball).size / 1024 / 1024).toFixed(1)} MiB)`);
}

/** The newest `*-armv7.tar.gz` of `artifacts/`. */
const newestArtifact = (): string => {
  const candidates = existsSync(outDir) ? readdirSync(outDir).filter((file) => file.endsWith('-armv7.tar.gz')) : [];
  const newest = candidates.map((file) => join(outDir, file)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  return newest ?? fail('no artifact in artifacts/: run pnpm artifact:armv7 first');
};

const verifyChecksum = (tarball: string): void => {
  const checksumFile = `${tarball}.sha256`;
  if (!existsSync(checksumFile)) fail(`${checksumFile} is missing`);
  const expected = readFileSync(checksumFile, 'utf8').trim().split(/\s+/);
  const actual = createHash('sha256').update(readFileSync(tarball)).digest('hex');
  if (expected[0] !== actual || expected[1] !== basename(tarball)) fail(`the SHA-256 of ${basename(tarball)} is not the one of ${basename(checksumFile)}`);
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Checks one condition of the acceptance; the list of failures is printed at the end. */
const failures: string[] = [];
const check = (condition: boolean, message: string): void => {
  console.error(`${condition ? 'ok  ' : 'FAIL'} ${message}`);
  if (!condition) failures.push(message);
};

// Rasterizes a small SVG with a text through `@magicdashboard/renderer/resvg` (the native module
// and the font files of the artifact) and prints the first pixel.
const rasterizeCheck = [
  "const { resvgRasterize } = await import('@magicdashboard/renderer/resvg');",
  "const svg = '<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"40\" height=\"20\"><rect width=\"40\" height=\"20\" fill=\"#ff0000\"/><text x=\"2\" y=\"15\" font-family=\"Inter\" font-size=\"12\">Ag</text></svg>';",
  'const rgba = resvgRasterize(svg, 40, 20);',
  "console.log(JSON.stringify({ arch: process.arch, node: process.version, length: rgba.length, first: [...rgba.slice(0, 4)] }));",
].join('\n');

// Card 3.2: the HAT (E) helper and the vendored official driver files are in the artifact, at the
// path that the adapter resolves, with the driver bytes of PROVENANCE.md; and the panel check CLI
// is there. The runtime container has no Python (the Pi has it): the helper is not run here.
// With the profile hat-e (card 3.4), the start-up check of the server is run (and must fail here).
const HAT_E_DRIVER_SHA256: Readonly<Record<string, string>> = {
  'epd7in3e.py': '8fcb4d2c0d9e30444463ec93854d7ae270548167042c698a018ed6c61cb3add6',
  'epdconfig.py': 'e53e361f5061b3a62ca143001e20afc530593035556addd57ecd4dbf815ec9f3',
};
const hatEHelperCheck = [
  "const { HAT_E_HELPER_PATH } = await import('@magicdashboard/display/adapters');",
  "const { existsSync, readFileSync } = await import('node:fs');",
  "const { createHash } = await import('node:crypto');",
  "const { dirname, join } = await import('node:path');",
  "const driver = join(dirname(HAT_E_HELPER_PATH), 'waveshare_epd');",
  "const sha = (file) => existsSync(join(driver, file)) ? createHash('sha256').update(readFileSync(join(driver, file))).digest('hex') : null;",
  "console.log(JSON.stringify({ helper: existsSync(HAT_E_HELPER_PATH), init: existsSync(join(driver, '__init__.py')), license: existsSync(join(driver, 'LICENSE')), panelCheck: existsSync('dist/panel-check.js'), sha256: { 'epd7in3e.py': sha('epd7in3e.py'), 'epdconfig.py': sha('epdconfig.py') } }));",
].join('\n');

async function checkArtifact(tarballArgument: string | undefined): Promise<void> {
  const tarball = tarballArgument === undefined ? newestArtifact() : resolve(process.env['INIT_CWD'] ?? process.cwd(), tarballArgument);
  if (!existsSync(tarball)) fail(`${tarball} does not exist`);
  verifyChecksum(tarball);
  const file = basename(tarball);
  const name = file.slice(0, -'.tar.gz'.length);
  const releaseDir = `/opt/magicdashboard/releases/${name}`;

  console.error(`artifact:armv7:check: runtime image (${PLATFORM})`);
  buildImage('runtime', RUNTIME_IMAGE);

  // The same steps as on the Pi (docs/hardware/checklist.md): root verifies and extracts the
  // tarball, makes the config, the data folder and the lock folder; then the server runs as an
  // unprivileged user in production mode.
  const config = JSON.stringify({ port: 8080, bindHost: '0.0.0.0', allowedHosts: ['localhost', '127.0.0.1'], dataDir: '/var/lib/magicdashboard', profile: 'file', simulateHatE: false });
  const script = [
    'set -eu',
    'cd /artifacts',
    `sha256sum -c "${file}.sha256"`,
    `mkdir -p "${releaseDir}"`,
    `tar -xzf "${file}" -C /opt/magicdashboard/releases`,
    'mkdir -p /etc/magicdashboard',
    `printf "%s\\n" '${config}' > /etc/magicdashboard/config.json`,
    `install -d -o ${RUN_UID} -g ${RUN_UID} /var/lib/magicdashboard /run/magicdashboard`,
    `cd "${releaseDir}"`,
    `exec setpriv --reuid=${RUN_UID} --regid=${RUN_UID} --clear-groups env NODE_ENV=production node app/dist/main.js`,
  ].join('\n');

  const container = run(
    'docker',
    ['run', '--detach', '--init', '--platform', PLATFORM, '--publish', '127.0.0.1::8080', '-v', `${dirname(tarball)}:/artifacts:ro`, RUNTIME_IMAGE, 'sh', '-c', script],
    { capture: true },
  );
  // Ctrl+C or SIGTERM during the check: remove the container (the `finally` does not run when the
  // signal ends Node).
  const stop = (signal: NodeJS.Signals): void => {
    spawnSync('docker', ['rm', '--force', container], { stdio: 'ignore' });
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let completed = false;
  try {
    const mapping = run('docker', ['port', container, '8080/tcp'], { capture: true }).split('\n')[0] ?? '';
    const base = `http://${mapping}`;
    console.error(`artifact:armv7:check: ${name} in container ${container.slice(0, 12)}, ${base}`);

    // Wait for `GET /api/health` = 200 (the server is "starting" before).
    const deadline = performance.now() + START_TIMEOUT_MS;
    let health: Response | undefined;
    while (performance.now() < deadline) {
      const state = run('docker', ['inspect', '--format', '{{.State.Running}}', container], { capture: true });
      if (state !== 'true') break;
      const left = Math.max(1, Math.min(HEALTH_REQUEST_TIMEOUT_MS, deadline - performance.now()));
      health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(left) }).catch(() => undefined);
      if (health?.status === 200) break;
      await sleep(1000);
    }
    check(health?.status === 200, 'GET /api/health responds 200');
    if (health?.status === 200) {
      const body = (await health.json()) as { status?: unknown };
      check(body.status === 'ok', 'GET /api/health gives {"status":"ok"}');

      const index = await fetch(`${base}/`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      const html = await index.text();
      check(index.status === 200, 'GET / responds 200');
      check(index.headers.get('content-type') === 'text/html; charset=utf-8', 'GET / is HTML');
      check(index.headers.get('content-security-policy') === EDITOR_CSP, 'GET / has the strict CSP of the editor');
      check(html.includes('<div id="root">'), 'GET / is the editor index.html');
      const script = /<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
      check(script !== undefined, 'the editor index names its script in /assets/');
      if (script !== undefined) {
        const asset = await fetch(`${base}${script}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        await asset.arrayBuffer();
        check(asset.status === 200 && asset.headers.get('content-type') === 'text/javascript; charset=utf-8', `GET ${script} serves the editor script`);
      }

      const raster = spawnSync('docker', ['exec', '--user', `${RUN_UID}:${RUN_UID}`, '--workdir', `${releaseDir}/app`, container, 'node', '--input-type=module', '-e', rasterizeCheck], { encoding: 'utf8' });
      const result = raster.status === 0 ? (JSON.parse(raster.stdout) as { arch: string; node: string; length: number; first: number[] }) : undefined;
      if (result === undefined) console.error(raster.stderr);
      check(result?.arch === 'arm', `the artifact runs on 32-bit ARM (process.arch ${result?.arch ?? '?'}, Node ${result?.node ?? '?'})`);
      check(result?.length === 40 * 20 * 4 && result.first.join(',') === '255,0,0,255', 'the native @resvg/resvg-js of the artifact rasterizes an SVG with the fonts of the artifact');

      const hatE = spawnSync('docker', ['exec', '--user', `${RUN_UID}:${RUN_UID}`, '--workdir', `${releaseDir}/app`, container, 'node', '--input-type=module', '-e', hatEHelperCheck], { encoding: 'utf8' });
      const files = hatE.status === 0 ? (JSON.parse(hatE.stdout) as { helper: boolean; init: boolean; license: boolean; panelCheck: boolean; sha256: Record<string, string | null> }) : undefined;
      if (files === undefined) console.error(hatE.stderr);
      check(files?.helper === true && files.init && files.license, 'the HAT (E) helper and the vendored driver package are at the path of the adapter (card 3.2)');
      check(files !== undefined && Object.entries(HAT_E_DRIVER_SHA256).every(([file, sha]) => files.sha256[file] === sha), 'the vendored driver files have the sha256 of PROVENANCE.md');
      check(files?.panelCheck === true, 'app/dist/panel-check.js is in the artifact');

      // Card 3.4: the server of the artifact with the profile hat-e, in a second process (development
      // environment, its own data folder and lock, another port). The container has no SPI, no GPIO
      // and no Python: the start-up check must stop the start-up with an error that names the device.
      const hatEStart = spawnSync(
        'docker',
        ['exec', '--user', `${RUN_UID}:${RUN_UID}`, '--workdir', `${releaseDir}/app`, container, 'sh', '-c', 'd=$(mktemp -d) && exec env MAGICDASHBOARD_DATA_DIR="$d" MAGICDASHBOARD_PROFILE=hat-e MAGICDASHBOARD_PORT=8081 node dist/main.js'],
        { encoding: 'utf8', timeout: START_TIMEOUT_MS },
      );
      const named = /The server did not start: HAT \(E\) adapter: missing [^\n]*\/dev\/spidev0\.0/.test(hatEStart.stderr);
      if (hatEStart.status !== 1 || !named) console.error(hatEStart.stderr);
      check(hatEStart.status === 1 && named, 'with the profile hat-e and no SPI device, the server stops at start-up with an error that names /dev/spidev0.0 (card 3.4)');
    }
    completed = true;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    if (!completed || failures.length > 0) spawnSync('docker', ['logs', '--tail', '50', container], { stdio: 'inherit' });
    spawnSync('docker', ['rm', '--force', container], { stdio: 'ignore' });
  }
  if (failures.length > 0) fail(`${failures.length} check(s) failed`);
  console.error(`artifact:armv7:check: ${file} passed`);
}

const command = process.argv[2];
try {
  if (command === 'build') build();
  else if (command === 'check') await checkArtifact(process.argv[3]);
  else fail('usage: node tools/artifact/armv7.ts build|check [artifacts/<file>.tar.gz]');
} catch (error) {
  console.error(`artifact:armv7: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
