import { spawn } from 'node:child_process';

/** One run of the helper: its arguments, its standard input and the Node-side time limits. */
export type HelperRequest = {
  readonly args: readonly string[];
  /** Written to standard input, then standard input is closed. Absent: an empty input. */
  readonly input?: Uint8Array;
  /** After this time, the runner sends SIGTERM (the helper then cuts PWR and exits). */
  readonly timeoutMs: number;
  /** After the SIGTERM, the time before SIGKILL. */
  readonly killGraceMs: number;
};

export type HelperResult = {
  /** The exit code, or `null` if a signal stopped the process. */
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  /** True when the runner stopped the process because of `timeoutMs`. */
  readonly timedOut: boolean;
  /** The last part of standard error (at most `STDERR_LIMIT` characters). */
  readonly stderr: string;
};

/**
 * Starts the helper once. Resolves when the process ends (also with a non-zero code or a
 * signal); rejects only if the process cannot start (for example, the interpreter is missing).
 */
export type HelperRunner = (request: HelperRequest) => Promise<HelperResult>;

export type SpawnRunnerOptions = {
  /** The interpreter: an absolute path, never a shell. */
  readonly command: string;
  /** The arguments before the request arguments (for Python: `-I -B <helper path>`). */
  readonly commandArgs: readonly string[];
  /** The complete environment of the process (nothing comes from the server environment). */
  readonly env: Readonly<Record<string, string>>;
  /** The working folder of the process. Absent: the folder of the Node process. */
  readonly cwd?: string;
};

/** The longest part of standard error that the runner keeps (the end of it). */
export const STDERR_LIMIT = 4096;

/**
 * The runner of the adapter: `child_process.spawn` with a fixed command and fixed arguments,
 * `shell: false` (AGENTS.md rule 10), standard output ignored, and standard error kept for the
 * error message. On the timeout: SIGTERM, then SIGKILL after `killGraceMs`.
 */
export const spawnHelperRunner =
  (options: SpawnRunnerOptions): HelperRunner =>
  (request) =>
    new Promise((resolve, reject) => {
      const child = spawn(options.command, [...options.commandArgs, ...request.args], {
        stdio: ['pipe', 'ignore', 'pipe'],
        env: { ...options.env },
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        shell: false,
      });
      let settled = false;
      let stderr = '';
      let timedOut = false;
      let killTimer: NodeJS.Timeout | undefined;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
        killTimer = setTimeout(() => child.kill('SIGKILL'), request.killGraceMs);
      }, request.timeoutMs);
      const clear = () => {
        clearTimeout(timer);
        if (killTimer !== undefined) clearTimeout(killTimer);
      };

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-STDERR_LIMIT);
      });
      child.on('error', (error) => {
        // The process did not start (`close` can follow: `settled` ignores it).
        if (settled) return;
        settled = true;
        clear();
        reject(error);
      });
      child.on('close', (exitCode, signal) => {
        if (settled) return;
        settled = true;
        clear();
        resolve({ exitCode, signal, timedOut, stderr: stderr.trim() });
      });
      // A helper that exits before it reads all the input (for example on a usage error) closes
      // the pipe: the write then fails with EPIPE. The exit code tells the result, not this error.
      child.stdin.on('error', () => undefined);
      child.stdin.end(request.input ?? new Uint8Array(0));
    });
