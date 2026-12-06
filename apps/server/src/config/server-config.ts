import { readFile as nodeReadFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

import { z } from 'zod';

/**
 * The configuration of the server (card 1.24) [PROPOSED, ADR-0018]: a JSON file and environment
 * variables that override it, validated with Zod when the server starts. An error names the
 * field (and the environment variable or the file that gave the value), so a bad config stops
 * the start-up at once and not later.
 *
 * `port`, `bindHost` and `allowedHosts` are for the HTTP server of card 1.25: this card only
 * validates them.
 */

/** The config file of the Pi (production). */
export const DEFAULT_CONFIG_PATH = '/etc/magicdashboard/config.json';

/** The environment variable that gives the path of the config file. */
export const CONFIG_PATH_ENV = 'MAGICDASHBOARD_CONFIG';

/** The environment variable of each field. A variable overrides the value of the file. */
export const CONFIG_ENV = {
  port: 'MAGICDASHBOARD_PORT',
  bindHost: 'MAGICDASHBOARD_BIND_HOST',
  allowedHosts: 'MAGICDASHBOARD_ALLOWED_HOSTS',
  dataDir: 'MAGICDASHBOARD_DATA_DIR',
  profile: 'MAGICDASHBOARD_PROFILE',
  simulateHatE: 'MAGICDASHBOARD_SIMULATE_HAT_E',
  editorDir: 'MAGICDASHBOARD_EDITOR_DIR',
} as const;

type FieldName = keyof typeof CONFIG_ENV;
const fieldNames = Object.keys(CONFIG_ENV) as FieldName[];

/**
 * `production` only when `NODE_ENV` is `production` (the systemd unit of the Pi sets it); else
 * `development`. In development, `bindHost` and `allowedHosts` have local defaults and the SPI
 * lock is in `dataDir`; in production they have no default and the lock is in `/run/magicdashboard`.
 */
export type ServerEnvironment = 'production' | 'development';

export const HAT_E_NO_ADAPTER_MESSAGE =
  'the profile "hat-e" is not available yet: the server does not use the HAT (E) adapter of card 3.2 before card 3.4 (ADR-0021). Use "file" (with simulateHatE: true for the 180 s policy); to test the panel, run node app/dist/panel-check.js in the release folder (docs/hardware/checklist.md, item 4)';

/** The display profiles that the server can start with now. */
export const SERVER_PROFILES = ['file'] as const;
export type ServerProfile = (typeof SERVER_PROFILES)[number];

export type ServerConfig = {
  /** The TCP port of the HTTP server (card 1.25). */
  readonly port: number;
  /** The address of the HTTP server (card 1.25). Default in development: `127.0.0.1`. */
  readonly bindHost: string;
  /** The values of the `Host` header that the HTTP server accepts (card 1.25). */
  readonly allowedHosts: readonly string[];
  /** The absolute folder of the store, the image cache and the PNG of the file profile. */
  readonly dataDir: string;
  readonly profile: ServerProfile;
  /** The file profile with the 180 s refresh policy of the HAT (E) (card 1.13b). */
  readonly simulateHatE: boolean;
  /**
   * The absolute folder of the editor build (card 1.28) [PROPOSED, ADR-0018]. Optional: the
   * default is the `dist` folder of the `@magicdashboard/editor` package.
   */
  readonly editorDir?: string;
  readonly environment: ServerEnvironment;
};

/** A configuration that the server cannot use. `field` is the field (or `(file)` for the file itself). */
export class ConfigError extends Error {
  readonly field: string;

  constructor(field: string, message: string, options?: { cause?: unknown }) {
    super(`Invalid server configuration: ${message}`, options);
    this.name = 'ConfigError';
    this.field = field;
  }
}

// A host name or an IP address as the `Host` header gives it (no port, no scheme).
const hostName = z
  .string()
  .min(1)
  .max(253)
  .regex(/^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$|^\[[0-9A-Fa-f:.]+\]$/, 'must be a host name or an IP address, without a port or a scheme');

const configSchema = z.strictObject({
  port: z.number().int().min(1).max(65_535),
  bindHost: z.union([z.ipv4(), z.ipv6(), z.literal('localhost')], { error: 'must be an IPv4 address, an IPv6 address or "localhost"' }),
  allowedHosts: z.array(hostName).min(1),
  dataDir: z.string().min(1).refine((value) => isAbsolute(value), 'must be an absolute path'),
  profile: z
    .string()
    .refine((value) => value !== 'hat-e', HAT_E_NO_ADAPTER_MESSAGE)
    .refine((value) => value === 'hat-e' || (SERVER_PROFILES as readonly string[]).includes(value), `must be one of: ${SERVER_PROFILES.join(', ')}`),
  simulateHatE: z.boolean(),
  editorDir: z
    .string()
    .min(1)
    .refine((value) => isAbsolute(value), 'must be an absolute path')
    .optional(),
});

const defaults = (environment: ServerEnvironment): Partial<Record<FieldName, unknown>> =>
  environment === 'development'
    ? { port: 8080, bindHost: '127.0.0.1', allowedHosts: ['localhost', '127.0.0.1'], profile: 'file', simulateHatE: false }
    : { port: 8080, profile: 'file', simulateHatE: false };

/** The value of one environment variable as the type of its field. A bad text stays a text, so the schema rejects it. */
const fromEnv = (field: FieldName, text: string): unknown => {
  switch (field) {
    case 'port':
      return /^\d+$/.test(text) ? Number(text) : text;
    case 'simulateHatE':
      return text === 'true' ? true : text === 'false' ? false : text;
    case 'allowedHosts':
      return text
        .split(',')
        .map((host) => host.trim())
        .filter((host) => host.length > 0);
    default:
      return text;
  }
};

export type LoadServerConfigOptions = {
  /** The environment variables (the composition root gives `process.env`). */
  env: Readonly<Record<string, string | undefined>>;
  /** Default: `readFile` of `node:fs/promises` (UTF-8). */
  readFile?: (path: string) => Promise<string>;
};

/**
 * Reads the config file (if there is one) and the environment variables, and validates the
 * result. The file is `MAGICDASHBOARD_CONFIG`, or `/etc/magicdashboard/config.json` in
 * production; in development without `MAGICDASHBOARD_CONFIG`, only the variables and the
 * defaults are used. Rejects with a `ConfigError` that names the field.
 */
export async function loadServerConfig(options: LoadServerConfigOptions): Promise<ServerConfig> {
  const { env } = options;
  const readFile = options.readFile ?? ((path: string) => nodeReadFile(path, 'utf8'));
  const environment: ServerEnvironment = env['NODE_ENV'] === 'production' ? 'production' : 'development';

  const explicitPath = env[CONFIG_PATH_ENV];
  const filePath = explicitPath !== undefined && explicitPath !== '' ? explicitPath : environment === 'production' ? DEFAULT_CONFIG_PATH : undefined;

  const merged: Record<string, unknown> = { ...defaults(environment) };
  const sourceOf = new Map<string, string>();

  if (filePath !== undefined) {
    let text: string;
    try {
      text = await readFile(filePath);
    } catch (error) {
      throw new ConfigError('(file)', `cannot read the config file ${filePath} (${error instanceof Error ? error.message : String(error)}).`, { cause: error });
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new ConfigError('(file)', `the config file ${filePath} is not valid JSON (${error instanceof Error ? error.message : String(error)}).`, { cause: error });
    }
    if (typeof json !== 'object' || json === null || Array.isArray(json)) {
      throw new ConfigError('(file)', `the config file ${filePath} must contain a JSON object.`);
    }
    for (const [key, value] of Object.entries(json)) {
      // `merged["__proto__"] = value` would set the prototype, and the strict check would not see it.
      if (key === '__proto__') throw new ConfigError(key, `unknown field "${key}" in ${filePath}. The fields are: ${fieldNames.join(', ')}.`);
      merged[key] = value;
      sourceOf.set(key, `in ${filePath}`);
    }
  }

  for (const field of fieldNames) {
    const text = env[CONFIG_ENV[field]];
    if (text === undefined || text === '') continue;
    merged[field] = fromEnv(field, text);
    sourceOf.set(field, `from ${CONFIG_ENV[field]}`);
  }

  const result = configSchema.safeParse(merged);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path[0] === undefined ? (issue?.code === 'unrecognized_keys' ? issue.keys.join(', ') : '(root)') : String(issue.path[0]);
    const where = sourceOf.get(field);
    const message =
      issue?.code === 'unrecognized_keys'
        ? `unknown field "${field}"${filePath === undefined ? '' : ` in ${filePath}`}. The fields are: ${fieldNames.join(', ')}.`
        : merged[field] === undefined && fieldNames.includes(field as FieldName)
          ? `the field "${field}" is required (set it in the config file or with ${CONFIG_ENV[field as FieldName]}).`
          : `the field "${field}"${where === undefined ? '' : ` (${where})`} is not valid${issue !== undefined && issue.path.length > 1 ? ` at ${issue.path.join('.')}` : ''}: ${issue?.message ?? 'invalid value'}.`;
    throw new ConfigError(field, message);
  }
  const { editorDir, ...fields } = result.data;
  return { ...fields, profile: fields.profile as ServerProfile, environment, ...(editorDir === undefined ? {} : { editorDir }) };
}
