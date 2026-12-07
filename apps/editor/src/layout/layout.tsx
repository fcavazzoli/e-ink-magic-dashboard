import { Link, NavLink, Outlet, useMatch } from 'react-router';

import { useConnectionStatus } from '../api/api-context';
import type { ConnectionStatus } from '../api/event-stream';

const connectionLabel: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  open: 'Connected',
  reconnecting: 'Reconnecting…',
};

function ConnectionBadge() {
  const status = useConnectionStatus();
  return (
    <span className={`connection connection-${status}`} role="status" aria-label="Connection to the device">
      {connectionLabel[status]}
    </span>
  );
}

/**
 * The mark of the editor: the six inks of the Spectra 6 panel of the HAT (E), the colors that the
 * device can really show. Decoration only.
 */
function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <span className="ink ink-black" />
      <span className="ink ink-white" />
      <span className="ink ink-red" />
      <span className="ink ink-yellow" />
      <span className="ink ink-green" />
      <span className="ink ink-blue" />
    </span>
  );
}

/**
 * The frame of each route: the title, the navigation and the connection status. The dashboard
 * editor is a workspace that fills the window (no page width and no page scroll).
 */
export function Layout() {
  const workspace = useMatch('/dashboards/:id') !== null;
  return (
    <div className={workspace ? 'shell shell-workspace' : 'shell'}>
      <header className="shell-header">
        <Link to="/" className="brand">
          <BrandMark />
          Magic Dashboard
        </Link>
        <nav aria-label="Main">
          <NavLink to="/" end>
            Overview
          </NavLink>
        </nav>
        <ConnectionBadge />
      </header>
      <main className="shell-main">
        <Outlet />
      </main>
    </div>
  );
}
