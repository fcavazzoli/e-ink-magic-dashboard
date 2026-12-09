import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { canonicalJson } from '@magicdashboard/capabilities';
import { readInstance, resolveSlots, validateDashboardWrite, type ProviderCatalog } from '@magicdashboard/core';
import { encodeFramePng, encodeIndexedFramePng, fileProfile, hatE } from '@magicdashboard/display';
import { loadFonts, renderDashboard } from '@magicdashboard/renderer';
import { resvgRasterize } from '@magicdashboard/renderer/resvg';
import { mockProviders, runProvider, systemTimers, type AnyProvider, type HttpClient, type Timers } from '@magicdashboard/sdk/provider';
import type { AnyCapability, Assets, WidgetRegistry } from '@magicdashboard/sdk/widget';
import { dashboardSchema, type Clock, type Ctx, type Dashboard, type Frame, type Snapshot, type SnapshotKey, type Theme } from '@magicdashboard/types';
import { registry as widgetRegistry } from '@magicdashboard/widgets';

// The `pnpm render <dashboard.json> --now <iso>` CLI (card 1.13) [PROPOSED, ADR-0018:
// `apps/server/scripts`]. It runs the mock providers with the provider SDK, makes the `slots`
// with `resolveSlots`, draws the frame with `renderDashboard` and writes the bytes of the
// profile `encode`. It uses only the pure part of the profile: it never makes an adapter
// (lint of card 1.4), and it never touches a display.

export const usage = `Usage: pnpm render <dashboard.json> --now <iso> [--out <file.png>] [--profile file|hat-e] [--locale <bcp47>] [--time-zone <iana>]

  --now        The wall-clock time of the render, ISO 8601 with Z or an offset (for example 2026-12-04T12:00:00Z). Required.
  --out        The PNG to write. Default: <dashboard file name>.png in the current folder.
  --profile    The display profile: "file" (free RGB PNG, the default) or "hat-e" (the HAT (E) preview:
               the frame quantized to the 6 panel colors, each painted with its measured color).
  --locale     The locale of the widgets (BCP 47). Default: en-US.
  --time-zone  The time zone of the widgets (IANA). Default: UTC.`;

/**
 * The profiles of the CLI: the theme to draw with and the PNG of the final frame. `hat-e` is
 * the preview of the panel (card 1.13; ADR-0018, row "`hat-e` preview as PNG"): `toPalette`,
 * then each panel code painted with its `measuredRgb`. Only pure parts: never a display.
 */
const profiles: { readonly [id in 'file' | 'hat-e']: { readonly theme: Theme; readonly png: (frame: Frame) => Uint8Array } } = {
  file: { theme: fileProfile.theme, png: (frame) => encodeFramePng(fileProfile.toPalette(frame)) },
  'hat-e': { theme: hatE.theme, png: (frame) => encodeIndexedFramePng(hatE.toPalette(frame)) },
};
type ProfileId = keyof typeof profiles;

export type RenderArgs = {
  readonly dashboardPath: string;
  readonly outPath: string;
  readonly now: Date;
  readonly profile: ProfileId;
  readonly locale: string;
  readonly timeZone: string;
};

export type ParsedArgs = { ok: true; args: RenderArgs } | { ok: false; message: string };

const isoWithZone = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;

/**
 * The time of `--now` in milliseconds, or `null`. `Date.parse` rolls over fields that do not
 * exist (2026-02-30 becomes 2026-03-02, T24:00 the next day), so each field is checked first.
 */
export const parseNow = (value: string): number | null => {
  const match = isoWithZone.exec(value);
  if (match === null) return null;
  const [year, month, day, hour, minute, second = 0, offsetHour = 0, offsetMinute = 0] = match.slice(1).map((field) => (field === undefined ? undefined : Number(field)));
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  const dayExists = date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day;
  if (!dayExists || hour! > 23 || minute! > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
};

const profileOf = (value: string): ProfileId | string =>
  Object.hasOwn(profiles, value) ? (value as ProfileId) : `Unknown profile "${value}". Available profiles: ${Object.keys(profiles).join(', ')}.`;

/**
 * Reads the command line. Relative paths are resolved from `cwd` (the folder where the user
 * typed `pnpm render`). It never throws: an error is a message for the user.
 */
export const parseRenderArgs = (argv: readonly string[], cwd: string): ParsedArgs => {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        now: { type: 'string' },
        out: { type: 'string', short: 'o' },
        profile: { type: 'string', default: 'file' },
        locale: { type: 'string', default: 'en-US' },
        'time-zone': { type: 'string', default: 'UTC' },
      },
    });
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) return { ok: false, message: `Give exactly one dashboard file (got ${positionals.length}).` };
  const dashboardPath = path.resolve(cwd, positionals[0] as string);

  if (values.now === undefined) return { ok: false, message: 'The option --now <iso> is required: the render uses no machine time.' };
  const nowMs = parseNow(values.now);
  if (nowMs === null) {
    return { ok: false, message: `--now "${values.now}" is not an ISO 8601 time with Z or an offset (for example 2026-12-04T12:00:00Z).` };
  }

  const profile = profileOf(values.profile);
  if (!Object.hasOwn(profiles, profile)) return { ok: false, message: profile };

  try {
    Intl.getCanonicalLocales(values.locale);
  } catch {
    return { ok: false, message: `--locale "${values.locale}" is not a BCP 47 locale.` };
  }
  const timeZone = values['time-zone'];
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    return { ok: false, message: `--time-zone "${timeZone}" is not an IANA time zone.` };
  }

  const outPath = path.resolve(cwd, values.out ?? `${path.basename(dashboardPath, path.extname(dashboardPath))}.png`);
  return { ok: true, args: { dashboardPath, outPath, now: new Date(nowMs), profile: profile as ProfileId, locale: values.locale, timeZone } };
};

/** A `Clock` that always gives the time of `--now`: the CLI never reads the machine time. */
export const fixedClock = (now: Date): Clock => ({
  monotonicNow: () => 0,
  wallNow: () => new Date(now.getTime()),
  isWallTimeSynced: () => true,
  bootId: () => 'render-cli',
});

const MINUTE_MS = 60_000;

/** The render context: the wall-clock time rounded down to the minute (architecture §5). */
export const ctxOf = (clock: Clock, locale: string, timeZone: string): Ctx => {
  if (!clock.isWallTimeSynced()) return { now: null, locale, timeZone };
  const ms = clock.wallNow().getTime();
  return { now: new Date(ms - (((ms % MINUTE_MS) + MINUTE_MS) % MINUTE_MS)), locale, timeZone };
};

/** The capabilities of all the slots of the widgets of the registry, one time each. */
const capabilitiesOf = (registry: WidgetRegistry): AnyCapability[] => {
  const byId = new Map<string, AnyCapability>();
  for (const widget of registry.list()) for (const slot of Object.values(widget.data)) byId.set(slot.capability.id, slot.capability);
  return [...byId.values()];
};

/** The CLI has no network: a mock provider never uses `http`, and a real one cannot run here. */
const offlineHttp: HttpClient = {
  request: () => Promise.reject(new Error('pnpm render has no network: only the mock providers run')),
};

/**
 * No images: the image cache (card 1.20) does not exist in the CLI, so `resolve` gives `null`
 * (the widget draws without the image) and nothing is downloaded. A local file of a widget
 * is an error, and the widget gets its error tile [PROPOSED, ADR-0018].
 */
const noAssets: Assets = {
  resolve: () => null,
  local: (file) => {
    throw new Error(`pnpm render does not serve the local file "${file}" of a widget`);
  },
};

export type SnapshotDeps = {
  readonly registry: WidgetRegistry;
  readonly providers: readonly AnyProvider[];
  readonly clock: Clock;
  readonly timers: Timers;
};

/** The catalog of `core` from a list of provider runtimes. */
export const catalogOf = (providers: readonly AnyProvider[]): ProviderCatalog => {
  const byId = new Map(providers.map((provider) => [provider.manifest.id as string, provider]));
  return { provides: (providerId, capabilityId) => byId.get(providerId)?.manifest.provides.some((cap) => cap.id === capabilityId) ?? false };
};

/**
 * One snapshot for each `SnapshotKey` of the dashboard: each provider runs one time through
 * `runProvider` of the provider SDK (card 1.9). A provider has no source for `observedAt`
 * (card 1.9), so `observedAt` and `fetchedAt` are both the time of the clock (the CLI gives
 * it `ctx.now`) [PROPOSED,
 * ADR-0018]: the data is fresh (`ok`) at the time of the render.
 */
export const fetchSnapshots = async (dashboard: Dashboard, deps: SnapshotDeps): Promise<Map<SnapshotKey, Snapshot>> => {
  const byId = new Map(deps.providers.map((provider) => [provider.manifest.id as string, provider]));
  const providers = catalogOf(deps.providers);
  const requests = new Map<SnapshotKey, { provider: AnyProvider; capability: AnyCapability; query: unknown }>();
  for (const instance of dashboard.widgets) {
    const view = readInstance(instance, { registry: deps.registry, providers });
    if (view.status === 'not-available') continue;
    for (const [name, usable] of Object.entries(view.slots)) {
      const capability = view.widget.data[name]?.capability;
      if (capability === undefined) continue;
      for (const item of Array.isArray(usable) ? usable : [usable]) {
        if (item === null || requests.has(item.key)) continue;
        const provider = byId.get(item.binding.providerId);
        if (provider !== undefined) requests.set(item.key, { provider, capability, query: item.binding.query });
      }
    }
  }

  const at = deps.clock.wallNow().toISOString();
  const snapshots = new Map<SnapshotKey, Snapshot>();
  // One request after the other, in the order of the dashboard: the same input gives the same snapshots.
  for (const [key, { provider, capability, query }] of requests) {
    const result = await runProvider(provider, capability, { query, config: {}, http: offlineHttp, timers: deps.timers });
    snapshots.set(key, {
      key,
      providerId: provider.manifest.id,
      capabilityId: capability.id,
      value: result.ok
        ? { data: result.data, dataHash: createHash('sha256').update(canonicalJson(result.data)).digest('hex'), observedAt: at, fetchedAt: at }
        : null,
      lastAttemptAt: at,
      lastError: result.ok ? null : result.error,
      seq: 1,
    });
  }
  return snapshots;
};

/** Reads and validates a dashboard file. It throws an error with a message for the user. */
export const readDashboard = async (file: string, registry: WidgetRegistry): Promise<Dashboard> => {
  let json: unknown;
  try {
    json = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read the dashboard ${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const parsed = dashboardSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`);
    throw new Error(`The dashboard ${file} is not valid:\n${issues.join('\n')}`);
  }
  const validation = validateDashboardWrite(parsed.data, null, { registry });
  if (!validation.ok) {
    // The message of `core` already starts with `<widget type> (<instance id>): `.
    const issues = validation.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`The dashboard ${file} is not valid:\n${issues.join('\n')}`);
  }
  return parsed.data;
};

export type RenderDeps = {
  readonly registry?: WidgetRegistry;
  /** Default: the mock providers of each capability of the registry, with the system timers. */
  readonly providers?: readonly AnyProvider[];
  readonly timers?: Timers;
  /** Receives a line for each widget that failed (only its instance id, never the error message). */
  readonly warn?: (line: string) => void;
};

export type RenderResult = { readonly frame: Frame; readonly bytes: Uint8Array };

/** Renders one dashboard to the bytes of the profile, without writing a file. */
export const renderFile = async (args: RenderArgs, deps: RenderDeps = {}): Promise<RenderResult> => {
  const registry = deps.registry ?? widgetRegistry;
  const timers = deps.timers ?? systemTimers();
  const providers = deps.providers ?? mockProviders(capabilitiesOf(registry), { timers, now: () => args.now });
  const profile = profiles[args.profile];
  const ctx = ctxOf(fixedClock(args.now), args.locale, args.timeZone);
  // The snapshots use the time of the render (`ctx.now`, rounded down to the minute): with
  // the unrounded `--now`, a snapshot would be in the future of the render.
  const clock = fixedClock(ctx.now ?? args.now);

  const dashboard = await readDashboard(args.dashboardPath, registry);
  const snapshots = await fetchSnapshots(dashboard, { registry, providers, clock, timers });
  const slots = resolveSlots(dashboard, snapshots, { registry, providers: catalogOf(providers), ctx });
  const frame = await renderDashboard(dashboard, slots, {
    registry,
    theme: profile.theme,
    fonts: await loadFonts(),
    assetsFor: () => noAssets,
    ctx,
    rasterize: resvgRasterize,
    // The error can contain secrets: only the instance id goes to the output.
    onTileError: (instanceId) => deps.warn?.(`The widget ${instanceId} failed: its box shows the error tile.`),
  });
  return { frame, bytes: profile.png(frame) };
};

export type CliIo = {
  readonly cwd: string;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
};

/** The CLI: it returns the exit code. */
export const runRenderCli = async (argv: readonly string[], io: CliIo): Promise<number> => {
  if (argv.includes('--help') || argv.includes('-h')) {
    io.stdout(usage);
    return 0;
  }
  const parsed = parseRenderArgs(argv, io.cwd);
  if (!parsed.ok) {
    io.stderr(`${parsed.message}\n\n${usage}`);
    return 2;
  }
  try {
    const { bytes } = await renderFile(parsed.args, { warn: io.stderr });
    await writeFile(parsed.args.outPath, bytes);
    io.stdout(`Wrote ${parsed.args.outPath} (800×480, profile ${parsed.args.profile}).`);
    return 0;
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : String(error));
    return 1;
  }
};
