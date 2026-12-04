import type { ConnectionId, DashboardId } from './ids.js';

// Commands (buttons, API and the system emit them; each one has a single handler)
export type Command =
  | { type: 'dashboard.next' }
  | { type: 'dashboard.prev' }
  | { type: 'dashboard.activate'; id: DashboardId }
  | { type: 'display.refresh' }
  | { type: 'device.showStatus' }
  | { type: 'device.reboot'; confirmed: boolean }
  | { type: 'connection.delete'; id: ConnectionId; confirmed: boolean }
  | { type: 'network.wifi.set'; ssid: string; psk: string; confirmed: boolean };
export type RedactedCommand =
  | Exclude<Command, { type: 'network.wifi.set' }>
  | { type: 'network.wifi.set'; ssid: string; psk?: never; confirmed: boolean }; // no psk: `psk?: never` also rejects a full Command
export type CommandSource = 'button' | 'api' | 'system';
