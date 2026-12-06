import { z } from 'zod';
import { idSchema, type ConnectionId, type DashboardId } from './ids.js';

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

// The schema of a command at the edge (HTTP body, button configuration). The command dispatcher
// (card 1.23) parses its input with it. `contracts.test.ts` checks that it gives `Command`.
// The objects strip unknown keys: a key that is not in the contract never reaches a handler.

export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('dashboard.next') }),
  z.object({ type: z.literal('dashboard.prev') }),
  z.object({ type: z.literal('dashboard.activate'), id: idSchema<'DashboardId'>() }),
  z.object({ type: z.literal('display.refresh') }),
  z.object({ type: z.literal('device.showStatus') }),
  z.object({ type: z.literal('device.reboot'), confirmed: z.boolean() }),
  z.object({ type: z.literal('connection.delete'), id: idSchema<'ConnectionId'>(), confirmed: z.boolean() }),
  z.object({ type: z.literal('network.wifi.set'), ssid: z.string().min(1), psk: z.string(), confirmed: z.boolean() }),
]);
