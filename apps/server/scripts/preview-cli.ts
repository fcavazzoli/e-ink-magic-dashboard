import path from 'node:path';
import { parseArgs } from 'node:util';
import { encode } from 'fast-png';
import { fileTheme } from '@magicdashboard/display';
import { loadFonts, renderTile } from '@magicdashboard/renderer';
import { resvgRasterize } from '@magicdashboard/renderer/resvg';
import type { AnyWidget, Assets, Size, WidgetRegistry } from '@magicdashboard/sdk/widget';
import type { SlotState, WidgetInstance } from '@magicdashboard/types';
import { ctxOf, fixedClock, parseNow } from './render-cli.ts';

// The `pnpm preview <widget>` CLI (card 1.36, ADR-0011 "Contributor experience" item 2) [PROPOSED,
// ADR-0018, row "pnpm preview"]. It draws one widget of the registry with the real renderer
// (`renderTile`, Satori and resvg, the theme of the file profile) for each example of the
// capabilities of its slots (`full`, `minimal`) at its minimum, default and maximum sizes, and
// writes one PNG for each: `<example>-<size name>.png`. It never reads the machine time and has
// no network: an image of the data is a gray placeholder.

/** The default time of the render: the time of the widget kit, so a preview is equal to the kit cases. */
export const DEFAULT_NOW = '2026-12-04T12:00:00Z';

export const usage = `Usage: pnpm preview <widget> [--config <json>] [--out <folder>] [--now <iso>] [--locale <bcp47>] [--time-zone <iana>]

  --config     The configuration of the widget instance, as a JSON object. Default: {}.
  --out        The folder of the PNG files. Default: .preview/<widget>/ in the current folder.
  --now        The wall-clock time of the render (ISO 8601 with Z or an offset). Default: ${DEFAULT_NOW}.
  --locale     The locale of the widget (BCP 47). Default: en-US.
  --time-zone  The time zone of the widget (IANA). Default: UTC.

It writes <example>-<size>.png for the examples full and minimal at the sizes min, default and max.`;

/** An 8×8 gray PNG: the image of each `ImageRef` of the data (no network). */
const placeholderImage =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEElEQVR4XmP4PlkKKxpiEgA+b2kBs+lgOwAAAABJRU5ErkJggg==';

const previewAssets: Assets = {
  resolve: () => placeholderImage,
  local: (file) => {
    throw new Error(`pnpm preview does not serve the local file "${file}" of a widget`);
  },
};

export const examples = ['full', 'minimal'] as const;

/** The data of each slot for one example: an `ok` state with the example of its capability (a list of one for a many slot). */
const dataOf = (widget: AnyWidget, example: (typeof examples)[number], observedAt: string): Record<string, SlotState<unknown> | SlotState<unknown>[]> =>
  Object.fromEntries(
    Object.entries(widget.data).map(([name, slot]) => {
      const state: SlotState<unknown> = { status: 'ok', value: slot.capability.data.parse(slot.capability.examples[example]), observedAt };
      return [name, slot.many ? [state] : state];
    }),
  );

export type PreviewDeps = {
  readonly registry: WidgetRegistry;
  readonly cwd: string;
  readonly writeFile: (file: string, bytes: Uint8Array) => Promise<void>;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
};

/** Runs `pnpm preview`. It gives the exit code: 0 written, 1 a render failed, 2 usage. */
export const runPreviewCli = async (argv: readonly string[], deps: PreviewDeps): Promise<number> => {
  const fail = (message: string): number => {
    deps.stderr(`${message}\n\n${usage}`);
    return 2;
  };
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        config: { type: 'string' },
        out: { type: 'string', short: 'o' },
        now: { type: 'string', default: DEFAULT_NOW },
        locale: { type: 'string', default: 'en-US' },
        'time-zone': { type: 'string', default: 'UTC' },
      },
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) return fail(`Give exactly one widget id (got ${positionals.length}).`);
  const id = positionals[0] as string;
  const widget = deps.registry.get(id);
  if (widget === undefined) return fail(`Unknown widget "${id}". The registry has: ${deps.registry.list().map((item) => item.id).join(', ')}.`);
  let config: unknown = {};
  if (values.config !== undefined) {
    try {
      config = JSON.parse(values.config) as unknown;
    } catch {
      return fail('--config is not JSON.');
    }
    if (typeof config !== 'object' || config === null || Array.isArray(config)) return fail('--config is not a JSON object.');
  }
  const nowMs = parseNow(values.now);
  if (nowMs === null) return fail(`--now "${values.now}" is not an ISO 8601 time with Z or an offset.`);
  try {
    Intl.getCanonicalLocales(values.locale);
    new Intl.DateTimeFormat('en-US', { timeZone: values['time-zone'] });
  } catch {
    return fail('--locale or --time-zone is not valid.');
  }

  const out = path.resolve(deps.cwd, values.out ?? path.join('.preview', id));
  const ctx = ctxOf(fixedClock(new Date(nowMs)), values.locale, values['time-zone']);
  const fonts = await loadFonts();
  const options = { registry: deps.registry, theme: fileTheme, fonts, assetsFor: () => previewAssets, ctx, rasterize: resvgRasterize };
  const sizes: [string, Size][] = [
    ['min', widget.size.min],
    ['default', widget.size.default],
    ['max', widget.size.max],
  ];
  let failed = 0;
  for (const example of examples) {
    for (const [sizeName, size] of sizes) {
      const name = `${example}-${sizeName}.png`;
      const instance = {
        instanceId: 'preview',
        widgetType: widget.id,
        widgetVersion: widget.version,
        layout: { x: 0, y: 0, w: size.w, h: size.h, zIndex: 0 },
        config,
        bindings: {},
      } as unknown as WidgetInstance;
      try {
        const tile = await renderTile(instance, dataOf(widget, example, new Date(nowMs).toISOString()), options);
        const file = path.join(out, name);
        await deps.writeFile(file, encode({ width: tile.w, height: tile.h, data: tile.rgba, channels: 4, depth: 8 }));
        deps.stdout(`wrote ${file} (${size.w}×${size.h})`);
      } catch (error) {
        failed++;
        deps.stderr(`${name}: the render failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  return failed === 0 ? 0 : 1;
};
