import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The media type of each file extension that a widget `assets/` folder can have
 * [PROPOSED, ADR-0018]. A file with a different extension is not served.
 */
export const WIDGET_ASSET_MEDIA_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
});

/** One file of a widget `assets/` folder, read one time at start-up. */
export type WidgetAsset = { readonly widgetId: string; readonly file: string; readonly bytes: Uint8Array; readonly mediaType: string };

/** The files of the `assets/` folders of the widgets, by the sha256 (hex) of their bytes. */
export type WidgetAssetIndex = { read(hash: string): WidgetAsset | undefined; readonly size: number };

/**
 * The folder with one folder for each widget (`<id>/assets/<file>`): the `src` folder of the
 * `@magicdashboard/widgets` package, next to its `dist` [PROPOSED, ADR-0018].
 */
export const defaultWidgetsSourceDir = (): string => join(dirname(dirname(fileURLToPath(import.meta.resolve('@magicdashboard/widgets')))), 'src');

const isMissing = (error: unknown): boolean => (error as { code?: unknown }).code === 'ENOENT' || (error as { code?: unknown }).code === 'ENOTDIR';

const listOrEmpty = async (path: string): Promise<{ name: string; isFile: boolean; isDirectory: boolean }[]> => {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map((entry) => ({ name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory() }));
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
};

/**
 * Reads the files of `<widgetsDir>/<id>/assets/` one time (card 1.25) [PROPOSED, ADR-0018]. The
 * key of each file is the sha256 of its bytes, so `GET /api/assets/:hash` never makes a path from
 * the request: it only looks in this closed index. Only regular files directly in `assets/`, with
 * an extension of `WIDGET_ASSET_MEDIA_TYPES`, go in the index (no links, no subfolders, no
 * `licenses.json`). A missing folder gives an empty index.
 */
export async function loadWidgetAssets(widgetsDir: string): Promise<WidgetAssetIndex> {
  const byHash = new Map<string, WidgetAsset>();
  for (const widget of await listOrEmpty(widgetsDir)) {
    if (!widget.isDirectory) continue;
    const assetsDir = join(widgetsDir, widget.name, 'assets');
    for (const entry of await listOrEmpty(assetsDir)) {
      const mediaType = WIDGET_ASSET_MEDIA_TYPES[extname(entry.name).toLowerCase()];
      if (!entry.isFile || mediaType === undefined) continue;
      const bytes = new Uint8Array(await readFile(join(assetsDir, entry.name)));
      const hash = createHash('sha256').update(bytes).digest('hex');
      byHash.set(hash, { widgetId: widget.name, file: entry.name, bytes, mediaType });
    }
  }
  return { read: (hash) => byHash.get(hash), size: byHash.size };
}
