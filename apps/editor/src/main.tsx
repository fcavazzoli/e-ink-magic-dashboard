// First: before any module makes a Zod schema.
import './zod-config';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';

import { ApiProvider } from './api/api-context';
import { createEditorServices } from './api/services';
import { loadWidgetFonts } from './canvas/fonts';
import { createRouter } from './router';
import './styles.css';

// The fonts of the widgets (ADR-0016). The canvas does not wait for them: the browser draws the
// text again when they are loaded. If a file does not load, the text stays in a fallback font of
// the browser: a warning, not an unhandled rejection.
loadWidgetFonts().catch((error: unknown) => {
  console.warn('The widget fonts did not load: the canvas uses a fallback font.', error);
});

// The composition root of the editor: it makes the services one time and gives them to the routes.
const services = createEditorServices({
  fetch: (input, init) => fetch(input, init),
  createEventSource: (url) => new EventSource(url),
  timers: {
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (handle) => window.clearTimeout(handle as number),
  },
});

const root = document.getElementById('root');
if (root === null) throw new Error('the element #root is missing in index.html');

createRoot(root).render(
  <StrictMode>
    <ApiProvider services={services}>
      <RouterProvider router={createRouter()} />
    </ApiProvider>
  </StrictMode>,
);
