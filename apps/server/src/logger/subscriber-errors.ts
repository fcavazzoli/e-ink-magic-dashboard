import type { EventBusOptions } from '../bus/event-bus.js';
import type { Logger } from './logger.js';

/**
 * The `onSubscriberError` of the event bus (card 1.15): logs the type of the event and the
 * thrown value, redacted by the logger. The composition root (card 1.24) connects it. It never
 * throws: a failing logger must not stop the delivery of events.
 */
export function createSubscriberErrorReporter(logger: Logger): EventBusOptions['onSubscriberError'] {
  return ({ eventType, error }) => {
    try {
      logger.error({ eventType, err: error }, 'event subscriber failed');
    } catch {
      // Nothing else can receive the error.
    }
  };
}
