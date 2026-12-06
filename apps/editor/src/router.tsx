import { createBrowserRouter } from 'react-router';

import { Layout } from './layout/layout';
import { DashboardRoute } from './routes/dashboard';
import { NotFound } from './routes/not-found';
import { Overview } from './routes/overview';

/**
 * The routes of the editor: React Router in SPA mode, no render server [PROPOSED, ADR-0018, row
 * "Editor router"]. The server gives `index.html` for each path that is not a file and not under
 * `/api`, so a reload of a route works.
 */
export const createRouter = () =>
  createBrowserRouter([
    {
      element: <Layout />,
      children: [
        { index: true, element: <Overview /> },
        { path: 'dashboards/:id', element: <DashboardRoute /> },
        { path: '*', element: <NotFound /> },
      ],
    },
  ]);
