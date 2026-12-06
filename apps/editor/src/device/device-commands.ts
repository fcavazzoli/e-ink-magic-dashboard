import { ApiError, type ApiClient } from '../api/api-client';

/**
 * The commands that the editor sends to the device (card 1.34): they replace the buttons in the
 * MVP (the buttons are optional, AGENTS.md rule 4). The editor sends a command and never does the
 * action itself (AGENTS.md rule 8): the dispatcher of the server activates the dashboard or asks
 * the coordinator for a refresh, and the coordinator keeps the minimum time between refreshes.
 */
export const DEVICE_COMMANDS = [
  { type: 'dashboard.prev', label: 'Previous dashboard' },
  { type: 'dashboard.next', label: 'Next dashboard' },
  { type: 'display.refresh', label: 'Refresh the display' },
] as const;

export type DeviceCommandType = (typeof DEVICE_COMMANDS)[number]['type'];

/** The last command that the user sent: one at a time. */
export type CommandRequest =
  | { readonly status: 'idle' }
  | { readonly status: 'sending'; readonly type: DeviceCommandType }
  | { readonly status: 'sent'; readonly type: DeviceCommandType }
  | { readonly status: 'failed'; readonly type: DeviceCommandType; readonly error: ApiError };

/**
 * Sends one command with `POST /api/commands` (card 1.25). The answer of the dispatcher is
 * `{ ok: true }`; a refused command is an error answer (for example `invalid` → 400), which the
 * API client gives as an `ApiError`.
 */
export async function sendDeviceCommand(client: Pick<ApiClient, 'send'>, type: DeviceCommandType): Promise<CommandRequest> {
  try {
    await client.send('POST', '/api/commands', { type });
    return { status: 'sent', type };
  } catch (error) {
    return { status: 'failed', type, error: error instanceof ApiError ? error : new ApiError(0, 'unknown', 'The editor could not read the answer of the server.') };
  }
}
