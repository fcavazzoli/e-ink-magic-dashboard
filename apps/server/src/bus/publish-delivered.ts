import type { DomainEvent } from '@magicdashboard/types';

import type { EventBus, EventOf } from './event-bus.js';

/**
 * Publishes `event` and resolves when the bus has delivered it to each subscriber. The bus
 * delivers in the order of subscription, so the subscribers that were there before this call
 * have started their reactions when the promise resolves. The bus does not wait for a returned
 * promise: to wait for a reaction, wait for the `settled()` of its module after this call.
 */
export const publishDelivered = (bus: EventBus, event: DomainEvent): Promise<void> =>
  new Promise<void>((resolve) => {
    const unsubscribe = bus.subscribe(event.type, (delivered: EventOf<DomainEvent['type']>) => {
      if (delivered !== event) return;
      unsubscribe();
      resolve();
    });
    bus.publish(event);
  });
