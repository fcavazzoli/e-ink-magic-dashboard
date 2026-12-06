import { useState } from 'react';

import { useApiClient, useCommandBudget } from '../api/api-context';
import { ApiErrorMessage } from '../api/resource-status';
import { COMMANDS_PER_WINDOW } from './command-budget';
import { DEVICE_COMMANDS, sendDeviceCommand, type CommandRequest, type DeviceCommandType } from './device-commands';

const IDLE: CommandRequest = { status: 'idle' };

const labelOf = (type: DeviceCommandType) => DEVICE_COMMANDS.find((command) => command.type === type)?.label ?? type;

function CommandStatus({ request }: { request: CommandRequest }) {
  switch (request.status) {
    case 'idle':
      return <p className="muted">The display shows a change at its next refresh.</p>;
    case 'sending':
      return <p className="muted">Sending “{labelOf(request.type)}”…</p>;
    case 'sent':
      return <p>The device accepted “{labelOf(request.type)}”.</p>;
    case 'failed':
      return request.error.code === 'rate_limited' ? (
        <p>The server got too many requests: wait one minute, then send “{labelOf(request.type)}” again.</p>
      ) : (
        <p>The device did not accept “{labelOf(request.type)}”.</p>
      );
  }
}

/**
 * The buttons and the status of the device commands, with no state of their own. While a command
 * waits for its answer, all the buttons are disabled: the editor sends one command at a time.
 * `limited`: the editor sent all the commands of its budget in the last minute (`command-budget.ts`),
 * so the buttons stay disabled until the oldest command leaves the window.
 * The error box (`role="alert"`) is next to the status region, not in it: two nested live regions
 * can make a screen reader read the same text two times.
 */
export function DeviceControlsView({ request, limited, onSend }: { request: CommandRequest; limited: boolean; onSend: (type: DeviceCommandType) => void }) {
  const disabled = request.status === 'sending' || limited;
  return (
    <section className="device-controls" aria-labelledby="device-controls-heading">
      <h2 id="device-controls-heading">Device controls</h2>
      <div className="device-buttons">
        {DEVICE_COMMANDS.map((command) => (
          <button key={command.type} type="button" disabled={disabled} onClick={() => onSend(command.type)}>
            {command.label}
          </button>
        ))}
      </div>
      <div role="status" aria-label="Command status">
        <CommandStatus request={request} />
        {limited ? <p>The editor sent {COMMANDS_PER_WINDOW} commands in the last minute: wait some seconds before the next one.</p> : null}
      </div>
      {request.status === 'failed' ? <ApiErrorMessage error={request.error} /> : null}
    </section>
  );
}

/**
 * Previous and next dashboard and a refresh from the editor (card 1.34): the commands of the
 * buttons, which are optional (ADR-0008). The SSE stream tells the result (`dashboard.activated`,
 * `refresh.scheduled`), so the overview shows the new active dashboard and the next refresh.
 */
export function DeviceControls() {
  const client = useApiClient();
  const { available, budget } = useCommandBudget();
  const [request, setRequest] = useState<CommandRequest>(IDLE);
  const onSend = (type: DeviceCommandType) => {
    // The budget keeps the editor under the API rate limit; a click on a disabled button does nothing.
    if (!budget.take()) return;
    setRequest({ status: 'sending', type });
    void sendDeviceCommand(client, type).then(setRequest);
  };
  return <DeviceControlsView request={request} limited={!available} onSend={onSend} />;
}
