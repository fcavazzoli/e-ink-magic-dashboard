import { createCommandDispatcher, type CommandDispatcher, type CommandHandlers } from '@magicdashboard/core';

import type { EventBus } from '../bus/event-bus.js';
import type { Logger } from '../logger/logger.js';

export type ServerDispatcherOptions = {
  /** The composition root gives `createCommandHandlers(...)`. */
  handlers: CommandHandlers;
  bus: Pick<EventBus, 'publish'>;
  logger: Logger;
};

/**
 * The command dispatcher of the server: the dispatcher of `core` with `command.issued` on the bus
 * and the handler errors in the redacting logger. The log line has the command type and the
 * error, never the command (it can hold a `psk`, AGENTS.md rule 9).
 */
export function createServerDispatcher(options: ServerDispatcherOptions): CommandDispatcher {
  const { handlers, bus, logger } = options;
  return createCommandDispatcher({
    handlers,
    publish: (event) => bus.publish(event),
    onHandlerError: ({ type, error }) => logger.error({ err: error, commandType: type }, 'command handler failed'),
  });
}
