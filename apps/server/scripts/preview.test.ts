import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareImages, decodePng } from '@magicdashboard/plugin-testing';
import { defineWidget, z, type AnyWidget, type WidgetRegistry } from '@magicdashboard/sdk/widget';
import { registry } from '@magicdashboard/widgets';
import { runPreviewCli, type PreviewDeps } from './preview-cli.ts';

// Card 1.36: `pnpm preview <widget>` writes PNGs of a widget with the real renderer for each
// example, at the minimum, default and maximum sizes.

const repoRoot = path.join(import.meta.dirname, '../../..');

/** A widget whose configuration has a required field, as the GitHub widget will have. */
const labelWidget: AnyWidget = defineWidget({
  id: 'label',
  version: 1,
  name: { es: 'Etiqueta', en: 'Label' },
  data: {},
  config: z.object({ text: z.string() }),
  size: { min: { w: 100, h: 50 }, default: { w: 100, h: 50 }, max: { w: 100, h: 50 } },
  freshness: { maxAgeMs: 60_000 },
  render: ({ config, size, theme }) => ({
    type: 'div',
    props: { style: { display: 'flex', width: size.w, height: size.h, backgroundColor: theme.colors.bg, color: theme.colors.fg }, children: config.text },
    key: null,
  }),
});
const labelRegistry: WidgetRegistry = { get: (id) => (id === labelWidget.id ? labelWidget : undefined), list: () => [labelWidget] };

const memory = () => {
  const files = new Map<string, Uint8Array>();
  const stderr: string[] = [];
  const deps: PreviewDeps = {
    registry,
    cwd: '/work',
    writeFile: async (file, bytes) => void files.set(file, bytes),
    stdout: () => {},
    stderr: (line) => stderr.push(line),
  };
  return { files, stderr, deps };
};

describe('pnpm preview', () => {
  it('writes one PNG of price for each example and size, with the size of the widget', async () => {
    const { files, stderr, deps } = memory();
    expect(await runPreviewCli(['price'], deps)).toBe(0);
    expect(stderr).toEqual([]);
    const price = registry.get('price');
    const sizes = { min: price?.size.min, default: price?.size.default, max: price?.size.max };
    expect([...files.keys()].sort()).toEqual(
      ['full', 'minimal'].flatMap((example) => Object.keys(sizes).map((size) => `/work/.preview/price/${example}-${size}.png`)).sort(),
    );
    for (const [file, bytes] of files) {
      const size = sizes[path.basename(file, '.png').split('-')[1] as keyof typeof sizes];
      const image = decodePng(bytes);
      expect({ w: image.width, h: image.height }).toEqual(size);
    }
  }, 60_000);

  it('draws the same image as the golden image of the kit for the full example at the default size', async () => {
    const { files, deps } = memory();
    expect(await runPreviewCli(['price', '--out', 'shots'], deps)).toBe(0);
    const preview = decodePng(files.get('/work/shots/full-default.png') as Uint8Array);
    const golden = decodePng(await readFile(path.join(repoRoot, 'packages/widgets/src/price/__golden__/full.png')));
    expect(compareImages(golden, preview).pass).toBe(true);
  }, 60_000);

  it('draws a widget with a required configuration field only with --config', async () => {
    const without = memory();
    expect(await runPreviewCli(['label'], { ...without.deps, registry: labelRegistry })).toBe(1);
    expect(without.files.size).toBe(0);

    const { files, stderr, deps } = memory();
    expect(await runPreviewCli(['label', '--config', '{"text":"Hi"}'], { ...deps, registry: labelRegistry })).toBe(0);
    expect(stderr).toEqual([]);
    expect(files.size).toBe(6);

    const bad = memory();
    expect(await runPreviewCli(['label', '--config', '[1]'], { ...bad.deps, registry: labelRegistry })).toBe(2);
    expect(await runPreviewCli(['label', '--config', '{'], { ...bad.deps, registry: labelRegistry })).toBe(2);
    expect(bad.files.size).toBe(0);
  }, 60_000);

  it('refuses an unknown widget and names the widgets of the registry', async () => {
    const { files, stderr, deps } = memory();
    expect(await runPreviewCli(['nope'], deps)).toBe(2);
    // The list comes from the registry, so a widget that a PR adds is also in it (card 1.37).
    expect(stderr.join('\n')).toContain(`The registry has: ${registry.list().map((widget) => widget.id).join(', ')}`);
    expect(files.size).toBe(0);
  });
});
