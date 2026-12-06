import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';

import { ApiProvider } from './api/api-context';
import { createEditorServices } from './api/services';
import { createRouter } from './router';
import './styles.css';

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
