// The installation check of cards 1.41 and 2.2 [PROPOSED, ADR-0018, row "Installation check"].
//
//   pnpm install:check [artifacts/<file>.tar.gz]
//
// Starts the `systemd` target of `infra/armv7/Dockerfile` (armv7 under QEMU, systemd as PID 1,
// the groups `spi` and `gpio`), and in it, as root and with the steps of
// docs/hardware/checklist.md ("Installation on the Pi"):
//   1. installs the artifact A (default: the newest in `artifacts/`) with its own `update.sh`;
//   1b. tries B3 (below) with a dataDir of another owner (/var/lib): update.sh must exit 1 and
//      change nothing (no chown, no release left, `current` on A, A still running);
//   2. installs a test fixture B1 whose migration changes the data folder and fails, with the
//      output of update.sh on /dev/full (each write fails, as on a lost SSH connection): update.sh
//      must exit 2, `current` must point to A, the data folder must equal the copy of before, and
//      A must answer `GET /api/health`;
//   3. installs a test fixture B2 whose migration writes a newer store format and whose server
//      never answers: update.sh must exit 3 (health check), with the same checks;
//   4. installs a fixture B3, an unchanged copy of A with another name: update.sh must exit 0,
//      `current` must point to B3, and A must stay as the previous release;
//   5. restarts the container (the Pi restart): the unit is enabled and starts, the process runs
//      as the user `magicdashboard` in the groups `spi` and `gpio`, and A answers.
//   6. (card 2.2) the unit has its limits: MemoryMax in the cgroup, the watchdog, KillMode=mixed,
//      TimeoutStopSec; the journald drop-in is installed and journald reads it; systemd gets the
//      watchdog pings of the server (`systemd-notify` through `execFile`) and does not restart it;
//   7. `kill -KILL` of the server: systemd restarts it after RestartSec (result `signal`), and it answers;
//   8. `kill -STOP` of the server (no more pings): the watchdog stops it and systemd restarts it
//      (result `watchdog`), and it answers;
//   9. `systemctl stop` with a second process in the unit (as the Python helper of a refresh):
//      only the server gets SIGTERM (KillMode=mixed); the log shows the display asleep before
//      `server stopped`, and the server exits with code 0.
// The fixtures are made here, in the container, from a copy of A: they never go into
// `artifacts/` or into a release. Docker must run. Not part of `pnpm turbo test` (slow).

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLATFORM = 'linux/arm/v7';
const IMAGE = 'magicdashboard-armv7-systemd:local';
const DATA_DIR = '/var/lib/magicdashboard';
const PREFIX = '/opt/magicdashboard';
/** The health timeout of update.sh for a release that starts: emulation is slow (the Pi has 60 s). */
const START_TIMEOUT_S = 240;
/** The health timeout of update.sh for the fixture that never answers: short, so the check is fast. */
const NEVER_HEALTHY_TIMEOUT_S = 20;
/** The time for systemd to boot in the container. */
const BOOT_TIMEOUT_MS = 120_000;
/** Card 2.2: the values of the unit [PROPOSED, ADR-0018, rows "systemd restart and limits" and "systemd watchdog"]. */
const WATCHDOG_S = 60;
/** RestartSec: the minimum refresh interval of the panel. */
const RESTART_S = 180;
const MEMORY_MAX_BYTES = String(512 * 1024 * 1024);
/** The file where a test-only ExecStopPost writes the result of each stop of the service. */
const RESULTS_LOG = '/var/log/magicdashboard-results.log';
/**
 * The files that the running server writes in the data folder (the frame, the provider snapshots,
 * the last refresh). A rollback starts A again, so these can change after the restore; each other
 * file must be equal to the copy of before the update.
 */
const RUNTIME_FILES: readonly string[] = ['./frame.png', './snapshots.json', './last-refresh.json'];

const repo = fileURLToPath(new URL('../../', import.meta.url));
const recipeDir = join(repo, 'infra/armv7');
const outDir = join(repo, 'artifacts');

const fail = (message: string): never => {
  throw new Error(message);
};

type Result = { status: number; stdout: string; stderr: string };

const spawn = (command: string, args: string[], input?: string): Result => {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    ...(input === undefined ? {} : { input }),
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error !== undefined) fail(`${command} did not start: ${result.error.message}`);
  return { status: result.status ?? -1, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
};

const run = (command: string, args: string[], input?: string): string => {
  const result = spawn(command, args, input);
  if (result.status !== 0) fail(`${command} ${args.slice(0, 3).join(' ')} failed with exit code ${String(result.status)}: ${result.stderr}`);
  return result.stdout;
};

const failures: string[] = [];
const check = (condition: boolean, message: string): void => {
  console.error(`${condition ? 'ok  ' : 'FAIL'} ${message}`);
  if (!condition) failures.push(message);
};

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const newestArtifact = (): string => {
  const candidates = existsSync(outDir) ? readdirSync(outDir).filter((file) => file.endsWith('-armv7.tar.gz')) : [];
  const newest = candidates.map((file) => join(outDir, file)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  return newest ?? fail('no artifact in artifacts/: run pnpm artifact:armv7 first');
};

// The fixture scripts. Each one replaces a file of a copy of A.
const fixtureHeader = '// TEST FIXTURE of pnpm install:check (card 1.41). Never in a release.\n';
const printPathsOrElse = (body: string): string =>
  `${fixtureHeader}import { writeFileSync } from 'node:fs';\nif (process.argv[2] === '--print-paths') {\n  await import('./migrate-real.js');\n} else {\n${body}\n}\n`;
const FAIL_MIGRATION = printPathsOrElse(
  [
    `  writeFileSync('${DATA_DIR}/dashboards.json', '{ "dashboards": [ half written');`,
    `  writeFileSync('${DATA_DIR}/fixture-was-here', 'fail-migration');`,
    "  console.error('fixture: the migration fails after it changed the data folder');",
    '  process.exitCode = 3;',
  ].join('\n'),
);
const NEWER_FORMAT_MIGRATION = printPathsOrElse(
  [
    `  writeFileSync('${DATA_DIR}/meta.json', '{ "formatVersion": 2 }\\n');`,
    `  writeFileSync('${DATA_DIR}/fixture-was-here', 'never-healthy');`,
    "  console.error('fixture: the store is now at format 2 (A cannot read it)');",
  ].join('\n'),
);
const NEVER_LISTENS = `${fixtureHeader}console.error('fixture: the server starts and never listens');\nsetInterval(() => undefined, 1 << 30);\n`;

const shellQuote = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

async function main(tarballArgument: string | undefined): Promise<void> {
  const tarball = tarballArgument === undefined ? newestArtifact() : resolve(process.env['INIT_CWD'] ?? process.cwd(), tarballArgument);
  if (!existsSync(tarball)) fail(`${tarball} does not exist`);
  if (!existsSync(`${tarball}.sha256`)) fail(`${tarball}.sha256 is missing`);
  const file = basename(tarball);
  const name = file.slice(0, -'.tar.gz'.length);
  const listing = run('tar', ['-tzf', tarball]).split('\n');
  for (const path of ['infra/update/update.sh', 'infra/systemd/magicdashboard.service', 'infra/journald/magicdashboard.conf', 'app/dist/migrate.js']) {
    if (!listing.includes(`${name}/${path}`)) fail(`${file} has no ${path}: it was built before card 2.2. Run pnpm artifact:armv7 again`);
  }
  const base = name.replace(/-armv7$/, '');
  const failMigration = `${base}-test-fail-migration-armv7`;
  const neverHealthy = `${base}-test-never-healthy-armv7`;
  const good = `${base}-test-good-armv7`;

  console.error(`install:check: systemd image (${PLATFORM})`);
  run('docker', ['build', '--platform', PLATFORM, '--target', 'systemd', '--tag', IMAGE, '--quiet', recipeDir]);

  // systemd as PID 1 in Docker Desktop: privileged, the cgroup tree of the host (cgroup v2) and a
  // tmpfs on /run (cleared at each restart, as on the Pi).
  const container = run('docker', [
    'run', '--detach', '--platform', PLATFORM, '--privileged', '--cgroupns=host',
    '-v', '/sys/fs/cgroup:/sys/fs/cgroup:rw', '--tmpfs', '/run', '--tmpfs', '/run/lock',
    '-v', `${dirname(tarball)}:/artifacts:ro`, IMAGE,
  ]);
  const stop = (signal: NodeJS.Signals): void => {
    spawnSync('docker', ['rm', '--force', container], { stdio: 'ignore' });
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  const sh = (script: string): Result => spawn('docker', ['exec', '-i', container, 'sh', '-c', script]);
  const shOk = (script: string): string => {
    const result = sh(script);
    if (result.status !== 0) fail(`a step in the container failed (${String(result.status)}): ${result.stderr}`);
    return result.stdout;
  };

  const waitForBoot = async (): Promise<void> => {
    const deadline = performance.now() + BOOT_TIMEOUT_MS;
    while (performance.now() < deadline) {
      const state = sh('systemctl is-system-running').stdout;
      if (state === 'running' || state === 'degraded') return;
      await sleep(1000);
    }
    fail('systemd did not boot in the container');
  };

  const health = (): number => {
    const result = sh(`node -e 'fetch("http://127.0.0.1:8080/api/health", { signal: AbortSignal.timeout(10000) }).then((r) => console.log(r.status), () => console.log(0))'`);
    return Number(result.stdout);
  };
  const waitForHealth = async (): Promise<number> => {
    const deadline = performance.now() + START_TIMEOUT_S * 1000;
    let status = health();
    while (status !== 200 && performance.now() < deadline) {
      await sleep(2000);
      status = health();
    }
    return status;
  };
  const current = (): string => sh(`readlink ${PREFIX}/current`).stdout;

  /**
   * Runs the update.sh of the tarball (as the admin does), and gives its exit code. With
   * `deadTerminal`, its stdout and stderr are /dev/full: each write fails (ENOSPC), as each write to
   * the terminal fails (EIO) after a lost SSH connection; the output is then only in update.log.
   */
  const update = (release: string, folder: string, timeouts: { health: number; rollback: number }, deadTerminal = false): number => {
    const script = [
      'set -u',
      'rm -rf /tmp/update && mkdir /tmp/update',
      `tar -xzf ${folder}/${release}.tar.gz -C /tmp/update ${release}/infra/update/update.sh || exit 99`,
      `MAGICDASHBOARD_HEALTH_TIMEOUT=${String(timeouts.health)} MAGICDASHBOARD_ROLLBACK_HEALTH_TIMEOUT=${String(timeouts.rollback)} sh /tmp/update/${release}/infra/update/update.sh ${folder}/${release}.tar.gz${deadTerminal ? ' >/dev/full 2>&1' : ''}`,
    ].join('\n');
    const started = performance.now();
    const result = sh(script);
    const output = deadTerminal ? `(output on /dev/full; the end of ${PREFIX}/update.log:)\n${sh(`tail -n 25 ${PREFIX}/update.log`).stdout}` : result.stderr;
    console.error(output.split('\n').map((line) => `    ${line}`).join('\n'));
    console.error(`    (exit ${String(result.status)} after ${((performance.now() - started) / 1000).toFixed(0)} s)`);
    return result.status;
  };

  // A listing of the data folder with the service stopped: path, mode, owner, size and SHA-256.
  const dataListing = (): string =>
    shOk(
      `systemctl stop magicdashboard && cd ${DATA_DIR} && find . -printf '%p %m %u:%g %s\\n' | sort && find . -type f -exec sha256sum {} + | sort -k 2`,
    );
  const withoutRuntimeFiles = (listing: string): string =>
    listing
      .split('\n')
      .filter((line) => !RUNTIME_FILES.some((path) => line.startsWith(`${path} `) || line.endsWith(`  ${path}`)))
      .join('\n');

  let completed = false;
  try {
    await waitForBoot();
    console.error(`install:check: ${name} in container ${container.slice(0, 12)}`);

    // The config of the device and a log file for the service (test-only drop-in: journald does
    // not start under QEMU emulation). The drop-in also writes the result of each stop of the
    // service ($SERVICE_RESULT, $EXIT_CODE, $EXIT_STATUS) to a file, as root (`+`): there is no
    // journal to read, and `systemctl show -p Result` is reset by the restart.
    const deviceConfig = { port: 8080, bindHost: '0.0.0.0', allowedHosts: ['localhost', '127.0.0.1'], dataDir: DATA_DIR, profile: 'file', simulateHatE: false };
    const config = JSON.stringify(deviceConfig);
    shOk(
      [
        'set -eu',
        'mkdir -p /etc/magicdashboard /etc/systemd/system/magicdashboard.service.d /fixtures/src /fixtures/work',
        `printf '%s\\n' ${shellQuote(config)} > /etc/magicdashboard/config.json`,
        "printf '[Service]\\nStandardOutput=append:/var/log/magicdashboard.log\\nStandardError=inherit\\n' > /etc/systemd/system/magicdashboard.service.d/test-log.conf",
        `printf '[Service]\\nExecStopPost=+/bin/sh -c "echo result=$$SERVICE_RESULT code=$$EXIT_CODE status=$$EXIT_STATUS >> ${RESULTS_LOG}"\\n' > /etc/systemd/system/magicdashboard.service.d/test-results.conf`,
        `cp /artifacts/${file} /artifacts/${file}.sha256 /fixtures/`,
        `tar -xzf /fixtures/${file} -C /fixtures/src`,
      ].join('\n'),
    );
    // The two fixtures: copies of A with a different name and one or two files replaced.
    const makeFixture = (fixture: string, files: Record<string, string>): void => {
      const writes = Object.entries(files).map(([path, text]) => `printf '%s' ${shellQuote(text)} > /fixtures/work/${fixture}/app/dist/${path}`);
      shOk(
        [
          'set -eu',
          `cp -a /fixtures/src/${name} /fixtures/work/${fixture}`,
          ...('migrate.js' in files ? [`mv /fixtures/work/${fixture}/app/dist/migrate.js /fixtures/work/${fixture}/app/dist/migrate-real.js`] : []),
          ...writes,
          `tar --owner=0 --group=0 -czf /fixtures/${fixture}.tar.gz -C /fixtures/work ${fixture}`,
          `cd /fixtures && sha256sum ${fixture}.tar.gz > ${fixture}.tar.gz.sha256`,
        ].join('\n'),
      );
    };
    makeFixture(failMigration, { 'migrate.js': FAIL_MIGRATION });
    makeFixture(neverHealthy, { 'migrate.js': NEWER_FORMAT_MIGRATION, 'main.js': NEVER_LISTENS });
    makeFixture(good, {});

    // 1. The first installation of A.
    console.error(`install:check: 1. install ${name}`);
    check(update(name, '/fixtures', { health: START_TIMEOUT_S, rollback: START_TIMEOUT_S }) === 0, 'update.sh installs A (exit 0)');
    check(current() === `releases/${name}`, `current -> releases/${name}`);
    check(sh('systemctl is-enabled magicdashboard').stdout === 'enabled', 'the unit is enabled');
    check(health() === 200, 'A answers GET /api/health with 200');
    check(sh(`stat -c '%a %U' ${PREFIX}/update.log`).stdout === '600 root', 'update.log is readable only by root (mode 600)');

    // 1b. A dataDir of another owner stops the update before any change.
    console.error(`install:check: 1b. install ${good} with dataDir /var/lib (a folder of root)`);
    const varLibBefore = shOk('stat -c %a:%U:%G /var/lib');
    shOk(`printf '%s\\n' ${shellQuote(JSON.stringify({ ...deviceConfig, dataDir: '/var/lib' }))} > /etc/magicdashboard/config.json`);
    check(update(good, '/fixtures', { health: START_TIMEOUT_S, rollback: START_TIMEOUT_S }) === 1, 'update.sh refuses the folder of another owner (exit 1)');
    shOk(`printf '%s\\n' ${shellQuote(config)} > /etc/magicdashboard/config.json`);
    check(shOk('stat -c %a:%U:%G /var/lib') === varLibBefore, `the owner and the mode of /var/lib do not change (${varLibBefore})`);
    check(sh(`test ! -e ${PREFIX}/releases/${good}`).status === 0, 'the extracted release is removed');
    check(current() === `releases/${name}` && health() === 200, 'current is still A, and A still runs');

    for (const [step, fixture, expected, reason, deadTerminal] of [
      [2, failMigration, 2, 'the migration fails (exit code of migrate.js), and each write to the terminal fails (/dev/full)', true],
      [3, neverHealthy, 3, `the health check does not respond in ${String(NEVER_HEALTHY_TIMEOUT_S)} s (test value; 60 s on the Pi)`, false],
    ] as const) {
      console.error(`install:check: ${String(step)}. install ${fixture}: ${reason}`);
      const before = dataListing();
      shOk('systemctl start magicdashboard');
      check((await waitForHealth()) === 200, 'A runs before the update');
      const exit = update(fixture, '/fixtures', { health: NEVER_HEALTHY_TIMEOUT_S, rollback: START_TIMEOUT_S }, deadTerminal);
      check(exit === expected, `update.sh rolls back with exit ${String(expected)} (got ${String(exit)})`);
      check(current() === `releases/${name}`, `current -> releases/${name} again`);
      if (deadTerminal) {
        check(sh(`grep -q 'rolled back to ${name}; it is healthy' ${PREFIX}/update.log`).status === 0, 'update.log has the messages that could not go to the terminal, up to the end of the rollback');
      }
      check(health() === 200, 'A answers GET /api/health with 200 after the rollback');
      check(sh(`test ! -e ${PREFIX}/releases/${fixture}`).status === 0, 'the failed release is removed');
      const after = dataListing();
      check(!after.includes('fixture-was-here'), 'the file that the fixture wrote is not in the data folder');
      check(withoutRuntimeFiles(after) === withoutRuntimeFiles(before), `the data folder equals the copy of before the update (except ${RUNTIME_FILES.join(', ')}, which the running A writes)`);
      if (withoutRuntimeFiles(after) !== withoutRuntimeFiles(before)) console.error(`--- before\n${before}\n--- after\n${after}`);
      shOk('systemctl start magicdashboard');
      check((await waitForHealth()) === 200, 'A answers again after a restart of the service');
    }

    // 4. A successful update over a running release.
    console.error(`install:check: 4. install ${good}: an update that works`);
    check(update(good, '/fixtures', { health: START_TIMEOUT_S, rollback: START_TIMEOUT_S }) === 0, 'update.sh installs B3 over A (exit 0)');
    check(current() === `releases/${good}`, `current -> releases/${good}`);
    check(sh(`test -d ${PREFIX}/releases/${name}`).status === 0, 'A stays as the previous release');
    check(health() === 200, 'B3 answers GET /api/health with 200');

    // 5. The Pi restart.
    console.error('install:check: 5. restart the container (the Pi restart)');
    run('docker', ['restart', container]);
    await waitForBoot();
    check(sh('systemctl is-enabled magicdashboard').stdout === 'enabled', 'the unit is still enabled');
    check((await waitForHealth()) === 200, 'the service starts after the restart and answers GET /api/health with 200');
    const identity = shOk(
      [
        'set -eu',
        'pid=$(systemctl show --property MainPID --value magicdashboard)',
        'uid=$(awk \'/^Uid:/ { print $2 }\' /proc/$pid/status)',
        'groups=$(awk \'/^Groups:/ { $1 = ""; print }\' /proc/$pid/status)',
        'printf "user=%s\\n" "$(getent passwd "$uid" | cut -d: -f1)"',
        'for gid in $groups; do printf "group=%s\\n" "$(getent group "$gid" | cut -d: -f1)"; done',
        'printf "shell=%s\\n" "$(getent passwd magicdashboard | cut -d: -f7)"',
      ].join('\n'),
    ).split('\n');
    check(identity.includes('user=magicdashboard'), 'the server runs as the user magicdashboard (not root)');
    check(identity.includes('group=spi') && identity.includes('group=gpio'), `the server process is in the groups spi and gpio (${identity.filter((line) => line.startsWith('group=')).join(', ')})`);
    check(identity.includes('shell=/usr/sbin/nologin'), 'the user magicdashboard has no login shell');

    // 6. The limits of the unit (card 2.2).
    console.error('install:check: 6. the limits of the unit, the journald drop-in and the watchdog pings');
    const show = (properties: string): Record<string, string> =>
      Object.fromEntries(
        shOk(`systemctl show -p ${properties} magicdashboard`)
          .split('\n')
          .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
      );
    const unit = show('Restart,RestartUSec,WatchdogUSec,NotifyAccess,KillMode,TimeoutStopUSec,TimeoutAbortUSec,MemoryMax,ControlGroup');
    check(unit['Restart'] === 'always' && unit['RestartUSec'] === '3min', `Restart=always, RestartSec=180s (${String(unit['Restart'])}, ${String(unit['RestartUSec'])})`);
    check(unit['WatchdogUSec'] === '1min' && unit['NotifyAccess'] === 'all', `WatchdogSec=60s with NotifyAccess=all (${String(unit['WatchdogUSec'])}, ${String(unit['NotifyAccess'])})`);
    check(unit['KillMode'] === 'mixed' && unit['TimeoutStopUSec'] === '5min', `KillMode=mixed, TimeoutStopSec=300s (${String(unit['KillMode'])}, ${String(unit['TimeoutStopUSec'])})`);
    check(unit['TimeoutAbortUSec'] === '15s', `TimeoutAbortSec=15s (${String(unit['TimeoutAbortUSec'])})`);
    check(unit['MemoryMax'] === MEMORY_MAX_BYTES, `MemoryMax=512M (${String(unit['MemoryMax'])})`);
    check(sh(`cat /sys/fs/cgroup${unit['ControlGroup'] ?? ''}/memory.max`).stdout === MEMORY_MAX_BYTES, 'the memory.max of the cgroup of the service is 512M (the kernel applies the limit)');
    check(sh('test -f /etc/systemd/journald.conf.d/magicdashboard.conf').status === 0, 'update.sh installed the journald drop-in');
    const journald = sh('systemd-analyze cat-config systemd/journald.conf').stdout;
    check(/^SystemMaxUse=64M$/m.test(journald) && /^RuntimeMaxUse=16M$/m.test(journald), 'journald reads the size limits of the drop-in (systemd-analyze cat-config)');
    const restartsBefore = Number(show('NRestarts')['NRestarts']);
    const pingBefore = Number(show('WatchdogTimestampMonotonic')['WatchdogTimestampMonotonic']);
    await sleep(((WATCHDOG_S / 2) + 10) * 1000);
    const after6 = show('WatchdogTimestampMonotonic,NRestarts');
    check(Number(after6['WatchdogTimestampMonotonic']) > pingBefore, 'systemd got a watchdog ping from the server in the last 40 s (WatchdogTimestamp moved)');
    check(Number(after6['NRestarts']) === restartsBefore, 'the watchdog did not restart a server that pings');

    const mainPid = (): string => show('MainPID')['MainPID'] ?? '0';
    const lastResult = (): string => sh(`tail -n 1 ${RESULTS_LOG}`).stdout;
    /** Waits until the service runs with a main pid other than `old` and answers 200, at most `timeoutS` seconds. */
    const waitForRestart = async (old: string, timeoutS: number): Promise<boolean> => {
      const deadline = performance.now() + timeoutS * 1000;
      while (performance.now() < deadline) {
        const pid = mainPid();
        if (pid !== '0' && pid !== old && health() === 200) return true;
        await sleep(2000);
      }
      return false;
    };

    // 7. A killed process restarts.
    console.error('install:check: 7. kill -KILL the server');
    const killed = mainPid();
    const killedAt = performance.now();
    shOk(`kill -KILL ${killed}`);
    check(await waitForRestart(killed, RESTART_S + START_TIMEOUT_S), `systemd restarts the killed server after ${String(RESTART_S)} s, and it answers GET /api/health with 200`);
    check(lastResult().startsWith('result=signal code=killed status=KILL'), `the stop result is "signal" (${lastResult()})`);
    check(performance.now() - killedAt >= RESTART_S * 1000, `the restart came ${String(RESTART_S)} s or more after the kill (the 180 s of the panel)`);

    // 8. A server that stops the watchdog ping restarts.
    console.error(`install:check: 8. kill -STOP the server: no ping for ${String(WATCHDOG_S)} s`);
    const stopped = mainPid();
    shOk(`kill -STOP ${stopped}`);
    check(await waitForRestart(stopped, WATCHDOG_S + 15 + RESTART_S + START_TIMEOUT_S), 'the watchdog stops the server without pings, systemd restarts it, and it answers');
    check(lastResult().startsWith('result=watchdog'), `the stop result is "watchdog" (${lastResult()})`);

    // 9. The orderly stop: SIGTERM only to the server, the display asleep, exit code 0.
    console.error('install:check: 9. systemctl stop with a second process in the unit');
    const cgroup = show('ControlGroup')['ControlGroup'] ?? '';
    // A second process in the cgroup of the service, as the helper of a refresh: it writes a file
    // if it gets SIGTERM. Started with setsid, so it is not a child of this `docker exec`.
    shOk(
      [
        'set -eu',
        'rm -f /tmp/second-process-signal /tmp/second-process.pid',
        `setsid sh -c 'echo $$ > /tmp/second-process.pid; trap "echo TERM > /tmp/second-process-signal; exit 0" TERM; while :; do sleep 1; done' </dev/null >/dev/null 2>&1 &`,
        'while [ ! -s /tmp/second-process.pid ]; do sleep 0.2; done',
        `echo "$(cat /tmp/second-process.pid)" > /sys/fs/cgroup${cgroup}/cgroup.procs`,
      ].join('\n'),
    );
    check(shOk(`cat /sys/fs/cgroup${cgroup}/cgroup.procs`).split('\n').includes(shOk('cat /tmp/second-process.pid')), 'the second process is in the cgroup of the service');
    const logLines = Number(shOk('wc -l < /var/log/magicdashboard.log'));
    shOk('systemctl stop magicdashboard');
    check(sh('test -e /tmp/second-process-signal').status !== 0, 'the second process did not get SIGTERM (KillMode=mixed: the helper of a refresh is not cut)');
    check(sh(`kill -0 "$(cat /tmp/second-process.pid)"`).status !== 0, 'after the server exited, systemd removed the second process (SIGKILL)');
    const stopLog = sh(`tail -n +${String(logLines + 1)} /var/log/magicdashboard.log`)
      .stdout.split('\n')
      .flatMap((line) => {
        try {
          return [String((JSON.parse(line) as { msg?: unknown }).msg)];
        } catch {
          return [];
        }
      });
    const asleepAt = stopLog.indexOf('display asleep');
    check(stopLog.includes('server stopping') && asleepAt > stopLog.indexOf('server stopping') && stopLog.at(-1) === 'server stopped', `the stop log: server stopping, display asleep, server stopped (${stopLog.slice(-6).join(' | ')})`);
    check(lastResult().startsWith('result=success code=exited status=0'), `the server exited with code 0 (${lastResult()})`);
    shOk('systemctl start magicdashboard');
    check((await waitForHealth()) === 200, 'the service starts again after the stop');
    completed = true;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    if (!completed || failures.length > 0) {
      console.error(sh(`tail -n 40 /var/log/magicdashboard.log; cat ${RESULTS_LOG}; systemctl status magicdashboard --no-pager`).stdout);
    }
    spawnSync('docker', ['rm', '--force', container], { stdio: 'ignore' });
  }
  if (failures.length > 0) fail(`${String(failures.length)} check(s) failed`);
  console.error(`install:check: ${file} passed`);
}

try {
  await main(process.argv[2]);
} catch (error) {
  console.error(`install:check: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
