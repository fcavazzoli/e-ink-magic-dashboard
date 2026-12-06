/**
 * The Content-Security-Policy of the Vite dev server (card 1.28) [PROPOSED, ADR-0018, row "CSP in
 * development"]. Only for `pnpm --filter @magicdashboard/editor dev`: the server never sends it.
 *
 * The difference from the strict CSP of production (`EDITOR_CSP` in
 * `apps/server/src/api/editor-files.ts`, ADR-0011):
 * - `script-src` adds the origin of the dev server and the nonce of this dev server process. The
 *   React refresh preamble of `@vitejs/plugin-react` is an inline `<script>`; Vite puts the nonce
 *   on it (`html.cspNonce`).
 * - `style-src` adds the nonce: in development, Vite injects each CSS import as a `<style>` element
 *   with the nonce.
 * - `connect-src` adds `ws://` on the origin of the dev server, for the HMR WebSocket.
 * In production there is no nonce, no inline script or style and no WebSocket.
 */
export function developmentCsp(options: { origin: string; nonce: string }): string {
  const { origin, nonce } = options;
  const ws = origin.replace(/^http/, 'ws');
  return [
    "default-src 'self'",
    `script-src 'self' ${origin} 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data: blob:",
    `connect-src 'self' ${ws}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');
}
