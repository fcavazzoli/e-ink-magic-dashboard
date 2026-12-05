import { EventEmitter } from 'node:events';
import type { DomainEvent } from '@magicdashboard/types';

export type EventType = DomainEvent['type'];
export type EventOf<T extends EventType> = Extract<DomainEvent, { type: T }>;

/**
 * A subscriber. The bus does not wait for a returned promise: it only reports a rejection.
 * So a slow or stuck subscriber does not stop the other subscribers or the next events.
 */
export type EventHandler<T extends EventType> = (event: EventOf<T>) => void | Promise<void>;

/**
 * Stops the delivery to the handler, also of the event that the bus delivers now: a handler that
 * an earlier handler unsubscribes during an event does not get that event. Calling it a second
 * time does nothing.
 */
export type Unsubscribe = () => void;

/**
 * What the bus gives to `onSubscriberError`: the type of the event and the thrown value (or the
 * rejection reason) as it is. The bus never makes a text of the error and never logs it: the
 * receiver (the logger of card 1.16) redacts it (AGENTS.md rule 9).
 */
export type SubscriberError = { eventType: EventType; error: unknown };

export type EventBusOptions = {
  /** Called one time for each subscriber that throws or rejects. If it throws or rejects, the bus ignores that. */
  onSubscriberError: (report: SubscriberError) => void;
};

export interface EventBus {
  /** Adds the event to the queue and returns. Delivery starts on the next tick (ADR-0005). */
  publish(event: DomainEvent): void;
  subscribe<T extends EventType>(type: T, handler: EventHandler<T>): Unsubscribe;
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof (value as { then?: unknown } | null | undefined)?.then === 'function';

/**
 * The in-memory server bus of ADR-0005 (Observer): a typed wrapper on a Node `EventEmitter`.
 * - FIFO: the events arrive in the order of `publish()`, to each subscriber.
 * - Never reentrant: an event published from a handler goes to the end of the queue. All the
 *   subscribers get the current event before any subscriber gets the new one.
 * - The first drain runs on the next tick. A drain delivers only the events that were in the queue
 *   when it started. The events published during a drain go to a new drain on `setImmediate`, so
 *   handlers that publish events in a cycle do not stop the Node event loop (I/O, timers).
 * - Errors are isolated for each subscriber, also asynchronous errors.
 * No Singleton: the composition root makes one instance and injects it.
 */
export function createEventBus(options: EventBusOptions): EventBus {
  const emitter = new EventEmitter();
  // Each SSE connection is one more subscriber: no limit, so no MaxListenersExceededWarning.
  emitter.setMaxListeners(0);
  let queue: DomainEvent[] = [];
  let scheduled = false;

  const report = (eventType: EventType, error: unknown) => {
    try {
      // An async callback is assignable to `() => void`: catch its rejection too, or Node
      // stops the process on an unhandled rejection.
      const result: unknown = options.onSubscriberError({ eventType, error });
      if (isThenable(result)) result.then(undefined, () => undefined);
    } catch {
      // A failing reporter must not stop the delivery. Nothing else can receive the error.
    }
  };

  const drain = () => {
    // Swap the queue (no O(n) shift for each event) and deliver only this batch. The events
    // that handlers publish now go to the new queue and to the next drain.
    const batch = queue;
    queue = [];
    let next = 0;
    try {
      while (next < batch.length) {
        const event = batch[next] as DomainEvent;
        next += 1;
        emitter.emit(event.type, event);
      }
    } finally {
      // If `emit` throws, keep the events of the batch that were not delivered, in front.
      if (next < batch.length) queue = batch.slice(next).concat(queue);
      if (queue.length > 0) {
        // `setImmediate`, not `nextTick`: the event loop runs I/O and timers between drains.
        setImmediate(drain);
      } else {
        scheduled = false;
      }
    }
  };

  return {
    publish(event) {
      queue.push(event);
      if (!scheduled) {
        scheduled = true;
        process.nextTick(drain);
      }
    },
    subscribe(type, handler) {
      let subscribed = true;
      const listener = (event: EventOf<typeof type>) => {
        // The EventEmitter copies its list before an event: skip a handler unsubscribed meanwhile.
        if (!subscribed) return;
        try {
          // A handler typed `void` can return any value (for example `(e) => list.push(e)`).
          const result: unknown = handler(event);
          if (isThenable(result)) {
            result.then(undefined, (error: unknown) => report(type, error));
          }
        } catch (error) {
          report(type, error);
        }
      };
      emitter.on(type, listener);
      return () => {
        if (!subscribed) return;
        subscribed = false;
        emitter.off(type, listener);
      };
    },
  };
}
