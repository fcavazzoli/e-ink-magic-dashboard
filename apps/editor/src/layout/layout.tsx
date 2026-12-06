import { Link, NavLink, Outlet } from 'react-router';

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

/** The frame of each route: the title, the navigation and the connection status. */
export function Layout() {
  return (
    <div className="shell">
      <header className="shell-header">
        <Link to="/" className="brand">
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
