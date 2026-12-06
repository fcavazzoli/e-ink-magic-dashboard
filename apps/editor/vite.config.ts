import { randomBytes } from 'node:crypto';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { developmentCsp } from './dev-csp';

// The editor (card 1.28). `vite build` writes `dist/`, which the server serves at `/` with the
// strict CSP. `vite` (the `dev` script) serves the editor with HMR on `MAGICDASHBOARD_EDITOR_PORT`
// (default 5173) and forwards `/api` (also the SSE stream) to the server on
// `MAGICDASHBOARD_API_URL` (default http://127.0.0.1:8080, the address of `pnpm dev:server`).
// The API accepts the `Origin` of the dev server: its host name is in `allowedHosts` and the port
// is not checked (ADR-0018, row "API request checks and their order").
const port = Number(process.env['MAGICDASHBOARD_EDITOR_PORT'] ?? 5173);
const apiUrl = process.env['MAGICDASHBOARD_API_URL'] ?? 'http://127.0.0.1:8080';

export default defineConfig(({ command }) => {
  // One nonce for each start of the dev server [PROPOSED, ADR-0018]. Only in development.
  const nonce = command === 'serve' ? randomBytes(16).toString('base64url') : undefined;
  return {
    plugins: [react()],
    ...(nonce === undefined ? {} : { html: { cspNonce: nonce } }),
    server: {
      host: 'localhost',
      port,
      strictPort: true,
      headers: nonce === undefined ? {} : { 'Content-Security-Policy': developmentCsp({ origin: `http://localhost:${port}`, nonce }) },
      proxy: { '/api': { target: apiUrl } },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      // No inline module preload polyfill: the strict CSP blocks nothing that the build makes.
      modulePreload: { polyfill: false },
      // Each asset is a file, never a `data:` URL: the fonts of the widgets load from the same
      // origin under `font-src 'self'` [PROPOSED, ADR-0018, row "Editor fonts"].
      assetsInlineLimit: 0,
    },
  };
});
