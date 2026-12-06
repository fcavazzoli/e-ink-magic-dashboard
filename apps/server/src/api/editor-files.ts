import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The strict Content-Security-Policy of the editor in production (ADR-0011, architecture §7):
 * `default-src 'self'; img-src 'self' data: blob:; connect-src 'self'`. No inline script, no
 * inline style element, no `eval`, no other origin. The other directives close what `default-src`
 * does not cover [PROPOSED, ADR-0018, card 1.28]: no plugins (`object-src`), no `<base>`
 * (`base-uri`), no frame of the editor in another page (`frame-ancestors`), and forms only to the
 * same origin (`form-action`). The CSP of the Vite dev server is in `apps/editor/dev-csp.ts`.
 */
export const EDITOR_CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

/**
 * The media type of each file extension that the editor build can have [PROPOSED, ADR-0018]. A
 * file with a different extension is not served.
 */
export const EDITOR_MEDIA_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  // The widget fonts of `packages/fonts` that the canvas loads (card 1.29).
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
});

/** One file of the editor build, read one time at start-up. */
export type EditorFile = {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  /** A file of `assets/`: Vite puts the hash of the content in its name, so it never changes. */
  readonly immutable: boolean;
};

/** The files of the editor build, by their URL path (`/index.html`, `/assets/index-abc.js`). */
export type EditorFiles = {
  file(urlPath: string): EditorFile | undefined;
  /** `index.html`: the response for each route of the editor (SPA). */
  readonly index: EditorFile;
  readonly size: number;
};

/**
 * The `dist` folder of the `@magicdashboard/editor` package (`vite build`) [PROPOSED, ADR-0018].
 * The `editorDir` field of the configuration replaces it (for example in the armv7 artifact).
 */
export const defaultEditorDir = (): string => join(dirname(fileURLToPath(import.meta.resolve('@magicdashboard/editor/package.json'))), 'dist');

const isMissing = (error: unknown): boolean => (error as { code?: unknown }).code === 'ENOENT' || (error as { code?: unknown }).code === 'ENOTDIR';

/**
 * Reads the editor build one time (card 1.28) [PROPOSED, ADR-0018]: each regular file of
 * `editorDir` and its subfolders with an extension of `EDITOR_MEDIA_TYPES`. The key is the URL
 * path, so a request never makes a file path: the server only looks in this closed index (the
 * same model as `loadWidgetAssets`). Returns `null` when the folder has no `index.html` (the
 * editor is not built): the server then serves only the API.
 */
export async function loadEditorFiles(editorDir: string): Promise<EditorFiles | null> {
  let entries;
  try {
    entries = await readdir(editorDir, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  const byPath = new Map<string, EditorFile>();
  for (const entry of entries) {
    const mediaType = EDITOR_MEDIA_TYPES[extname(entry.name).toLowerCase()];
    if (!entry.isFile() || mediaType === undefined) continue;
    const path = join(entry.parentPath, entry.name);
    const parts = relative(editorDir, path).split(sep);
    const bytes = new Uint8Array(await readFile(path));
    byPath.set(`/${parts.join('/')}`, { bytes, mediaType, immutable: parts[0] === 'assets' && parts.length > 1 });
  }
  const index = byPath.get('/index.html');
  if (index === undefined) return null;
  return { file: (urlPath) => byPath.get(urlPath), index, size: byPath.size };
}

/**
 * The response for the URL path of a `GET` that is not an API route: the file, or `index.html`
 * for a path with no file extension (a route of the editor, for example `/dashboards/abc`), or
 * `undefined` (404) for a missing file such as `/assets/old.js`.
 */
export function editorResponse(files: EditorFiles, urlPath: string): EditorFile | undefined {
  const file = files.file(urlPath);
  if (file !== undefined) return file;
  const last = urlPath.slice(urlPath.lastIndexOf('/') + 1);
  return last.includes('.') ? undefined : files.index;
}
