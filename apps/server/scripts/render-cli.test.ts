import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { diffBounds } from '@magicdashboard/display';
import { decode } from 'fast-png';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseRenderArgs, renderFile, runRenderCli, type RenderArgs } from './render-cli.ts';

const examples = path.join(import.meta.dirname, 'examples');
type Example = {
  widgets: { instanceId: string; layout: { x: number; y: number; w: number; h: number }; bindings: { quote: { providerId: string } } }[];
};
/** A new copy of the example dashboard, to change in one test. */
const example = (): Example => JSON.parse(readFileSync(path.join(examples, 'price.json'), 'utf8')) as Example;

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'render-cli-'));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const writeJson = (name: string, value: unknown): string => {
  const file = path.join(dir, name);
  writeFileSync(file, JSON.stringify(value));
  return file;
};

const args = (dashboardPath: string, extra: Partial<RenderArgs> = {}): RenderArgs => ({
  dashboardPath,
  outPath: path.join(dir, 'out.png'),
  now: new Date('2026-12-04T12:00:00Z'),
  profile: 'file',
  locale: 'en-US',
  timeZone: 'UTC',
  ...extra,
});

/** Runs the CLI in this process and keeps its output. */
const cli = async (argv: string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runRenderCli(argv, { cwd: dir, stdout: (line) => out.push(line), stderr: (line) => err.push(line) });
  return { code, stdout: out.join('\n'), stderr: err.join('\n') };
};

describe('pnpm render (in process)', () => {
  it.each(['btc', 'btc-minimal'])('draws the price widget %s with the mock data inside its own box only', async (instanceId) => {
    const alone = example();
    alone.widgets = alone.widgets.filter((widget) => widget.instanceId === instanceId);
    const box = alone.widgets[0]!.layout;
    const withPrice = await renderFile(args(writeJson(`${instanceId}.json`, alone)));
    const empty = await renderFile(args(writeJson('empty.json', { ...example(), widgets: [] })));

    // The widget box has pixels that the empty dashboard does not have, and nothing outside
    // the box changes.
    const changed = diffBounds(empty.frame, withPrice.frame);
    expect(changed).not.toBeNull();
    expect(changed!.x).toBeGreaterThanOrEqual(box.x);
    expect(changed!.y).toBeGreaterThanOrEqual(box.y);
    expect(changed!.x + changed!.w).toBeLessThanOrEqual(box.x + box.w);
    expect(changed!.y + changed!.h).toBeLessThanOrEqual(box.y + box.h);
  });

  it('gives an 800×480 PNG', async () => {
    const { bytes } = await renderFile(args(path.join(examples, 'price.json')));
    const png = Buffer.from(bytes);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }).toEqual({ width: 800, height: 480 });
  });

  it('draws the data of the mock provider: a binding to the error mock gives a different tile', async () => {
    const withMock = await renderFile(args(path.join(examples, 'price.json')));
    const failing = example();
    for (const widget of failing.widgets) widget.bindings.quote.providerId = 'mock:market.quote:error';
    const withError = await renderFile(args(writeJson('error.json', failing)));
    expect(diffBounds(withMock.frame, withError.frame)).not.toBeNull();
  });

  it('gives the same bytes for the same dashboard and --now', async () => {
    const first = await renderFile(args(path.join(examples, 'price.json')));
    const second = await renderFile(args(path.join(examples, 'price.json')));
    expect(Buffer.from(second.bytes).equals(Buffer.from(first.bytes))).toBe(true);
  });
});

describe('pnpm render: the command line', () => {
  it('writes the PNG to --out, resolved from the folder of the user', async () => {
    const result = await cli([path.join(examples, 'price.json'), '--now', '2026-12-04T12:00:00Z', '--out', 'relative.png']);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(path.join(dir, 'relative.png'));
  });

  it('accepts a leap day and a time with an offset', () => {
    const leap = parseRenderArgs(['a.json', '--now', '2028-02-29T23:59:59.500+05:30'], '/home/user');
    expect(leap.ok && leap.args.now.toISOString()).toBe('2028-02-29T18:29:59.500Z');
  });

  it('without --out, writes <dashboard file name>.png in the folder of the user', () => {
    const parsed = parseRenderArgs(['examples/price.json', '--now', '2026-12-04T12:00:00Z'], '/home/user');
    expect(parsed.ok && parsed.args.outPath).toBe('/home/user/price.png');
    expect(parsed.ok && parsed.args.dashboardPath).toBe('/home/user/examples/price.json');
  });

  it('writes the HAT (E) preview with --profile hat-e: only the 6 panel colors', async () => {
    const result = await cli([path.join(examples, 'price.json'), '--now', '2026-12-04T12:00:00Z', '--profile', 'hat-e', '--out', 'hat-e.png']);
    expect(result.code).toBe(0);
    const png = decode(readFileSync(path.join(dir, 'hat-e.png')));
    expect([png.width, png.height, png.channels]).toEqual([800, 480, 3]);
    const panelColors = new Set(['0,0,0', '255,255,255', '255,255,0', '255,0,0', '0,0,255', '0,255,0']);
    const colors = new Set<string>();
    for (let p = 0; p < 800 * 480; p += 1) colors.add(`${png.data[p * 3]},${png.data[p * 3 + 1]},${png.data[p * 3 + 2]}`);
    expect([...colors].filter((color) => !panelColors.has(color))).toEqual([]);
    // Text in theme colors (fg black, negative red, on white) gets no dots of other panel colors.
    expect([...colors].sort()).toEqual(['0,0,0', '255,0,0', '255,255,255']);
  });

  it('rejects an unknown profile and names the profiles that exist', async () => {
    const result = await cli([path.join(examples, 'price.json'), '--now', '2026-12-04T12:00:00Z', '--profile', 'lcd']);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Unknown profile "lcd". Available profiles: file, hat-e.');
  });

  it.each([
    [[], 'exactly one dashboard file'],
    [['a.json'], '--now <iso> is required'],
    [['a.json', '--now', 'tomorrow'], 'is not an ISO 8601 time'],
    [['a.json', '--now', '2026-12-04T12:00:00'], 'is not an ISO 8601 time'],
    // Fields that do not exist: `Date.parse` would roll them over to another time.
    [['a.json', '--now', '2026-02-30T12:00:00Z'], 'is not an ISO 8601 time'],
    [['a.json', '--now', '2026-12-04T24:00:00Z'], 'is not an ISO 8601 time'],
    [['a.json', '--now', '2026-12-04T12:60:00Z'], 'is not an ISO 8601 time'],
    [['a.json', '--now', '2026-12-04T12:00:00+24:00'], 'is not an ISO 8601 time'],
    [['a.json', '--now', '2026-12-04T12:00:00Z', '--time-zone', 'Mars/Base'], 'is not an IANA time zone'],
    [['a.json', '--now', '2026-12-04T12:00:00Z', '--locale', 'not a locale'], 'is not a BCP 47 locale'],
    [['a.json', '--now', '2026-12-04T12:00:00Z', '--colour', 'red'], "Unknown option '--colour'"],
  ])('rejects %j with a message', async (argv, message) => {
    const result = await cli(argv);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
  });

  it('rejects a dashboard that does not validate and names the widget and the field', async () => {
    const outside = example();
    outside.widgets[0]!.layout.x = 1590; // past the pasteboard (ADR-0026)
    const result = await cli([writeJson('outside.json', outside), '--now', '2026-12-04T12:00:00Z']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('is not valid');
    expect(result.stderr).toContain('widgets.0.layout.x: price (btc): ');
    // The widget is named one time for each issue.
    expect(result.stderr).not.toContain('btc (price)');
  });

  it('rejects a file that is not JSON', async () => {
    const file = path.join(dir, 'broken.json');
    writeFileSync(file, '{');
    const result = await cli([file, '--now', '2026-12-04T12:00:00Z']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`Cannot read the dashboard ${file}`);
  });
});
