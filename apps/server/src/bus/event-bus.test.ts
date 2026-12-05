import type { DashboardId, DomainEvent, SnapshotKey } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';
import { createEventBus, type SubscriberError } from './event-bus.js';

const snapshotUpdated = (key: string): DomainEvent => ({ type: 'snapshot.updated', key: key as SnapshotKey });
const dashboardChanged = (id: string): DomainEvent => ({ type: 'dashboard.changed', id: id as DashboardId });

const nextImmediate = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Waits until the bus delivered all the events in its queue. The first drain runs on the next
 * tick; the events published during a drain go to a later drain on `setImmediate`.
 */
const delivered = async () => {
  for (let i = 0; i < 10; i += 1) await nextImmediate();
};

function busWithErrors() {
  const errors: SubscriberError[] = [];
  const bus = createEventBus({ onSubscriberError: (report) => errors.push(report) });
  return { bus, errors };
}

describe('event bus', () => {
  it('gives each subscriber only the events of the type that it subscribed to', async () => {
    const { bus } = busWithErrors();
    const received: DomainEvent[] = [];
    bus.subscribe('snapshot.updated', (event) => {
      received.push(event);
    });

    bus.publish(dashboardChanged('d1'));
    bus.publish(snapshotUpdated('k1'));
    await delivered();

    expect(received).toEqual([snapshotUpdated('k1')]);
  });

  it('delivers on a later tick: no handler runs before publish() returns', async () => {
    const { bus } = busWithErrors();
    const log: string[] = [];
    bus.subscribe('snapshot.updated', () => {
      log.push('handler');
    });

    bus.publish(snapshotUpdated('k1'));
    log.push('after publish');
    await delivered();

    expect(log).toEqual(['after publish', 'handler']);
  });

  it('delivers the events in the order of publication, to each subscriber', async () => {
    const { bus } = busWithErrors();
    const first: string[] = [];
    const second: string[] = [];
    bus.subscribe('snapshot.updated', (event) => {
      first.push(event.key);
    });
    bus.subscribe('snapshot.updated', (event) => {
      second.push(event.key);
    });

    bus.publish(snapshotUpdated('k1'));
    bus.publish(snapshotUpdated('k2'));
    bus.publish(snapshotUpdated('k3'));
    await delivered();

    expect(first).toEqual(['k1', 'k2', 'k3']);
    expect(second).toEqual(['k1', 'k2', 'k3']);
  });

  it('queues an event published from a handler: all subscribers get the current event first', async () => {
    const { bus } = busWithErrors();
    const log: string[] = [];
    bus.subscribe('dashboard.changed', (event) => {
      log.push(`s1 ${event.type}`);
      bus.publish(snapshotUpdated('k1'));
      log.push('s1 returns');
    });
    bus.subscribe('dashboard.changed', (event) => {
      log.push(`s2 ${event.type}`);
    });
    bus.subscribe('snapshot.updated', (event) => {
      log.push(`s3 ${event.type}`);
    });

    bus.publish(dashboardChanged('d1'));
    await delivered();

    expect(log).toEqual(['s1 dashboard.changed', 's1 returns', 's2 dashboard.changed', 's3 snapshot.updated']);
  });

  it('keeps the order when a handler publishes and other events are already in the queue', async () => {
    const { bus } = busWithErrors();
    const keys: string[] = [];
    bus.subscribe('snapshot.updated', (event) => {
      keys.push(event.key);
      if (event.key === 'k1') bus.publish(snapshotUpdated('from-k1'));
    });

    bus.publish(snapshotUpdated('k1'));
    bus.publish(snapshotUpdated('k2'));
    await delivered();

    expect(keys).toEqual(['k1', 'k2', 'from-k1']);
  });

  it('a subscriber that throws does not stop the other subscribers, the next events or the publisher', async () => {
    const { bus, errors } = busWithErrors();
    const received: string[] = [];
    const failure = new Error('boom');
    bus.subscribe('snapshot.updated', () => {
      throw failure;
    });
    bus.subscribe('snapshot.updated', (event) => {
      received.push(event.key);
    });

    expect(() => {
      bus.publish(snapshotUpdated('k1'));
      bus.publish(snapshotUpdated('k2'));
    }).not.toThrow();
    await delivered();

    expect(received).toEqual(['k1', 'k2']);
    expect(errors).toEqual([
      { eventType: 'snapshot.updated', error: failure },
      { eventType: 'snapshot.updated', error: failure },
    ]);
  });

  it('a subscriber that rejects does not stop the other subscribers, and the rejection is reported', async () => {
    const { bus, errors } = busWithErrors();
    const received: string[] = [];
    const failure = new Error('async boom');
    bus.subscribe('snapshot.updated', async () => {
      await Promise.resolve();
      throw failure;
    });
    bus.subscribe('snapshot.updated', (event) => {
      received.push(event.key);
    });

    bus.publish(snapshotUpdated('k1'));
    await delivered();

    expect(received).toEqual(['k1']);
    expect(errors).toEqual([{ eventType: 'snapshot.updated', error: failure }]);
  });

  it('does not wait for an async subscriber: a promise that never settles does not block the next events', async () => {
    const { bus } = busWithErrors();
    const received: string[] = [];
    bus.subscribe('snapshot.updated', () => new Promise<void>(() => undefined));
    bus.subscribe('snapshot.updated', (event) => {
      received.push(event.key);
    });

    bus.publish(snapshotUpdated('k1'));
    bus.publish(snapshotUpdated('k2'));
    await delivered();

    expect(received).toEqual(['k1', 'k2']);
  });

  it('keeps the delivery when the error callback also fails', async () => {
    const bus = createEventBus({
      onSubscriberError: () => {
        throw new Error('the reporter fails');
      },
    });
    const received: string[] = [];
    bus.subscribe('snapshot.updated', () => {
      throw new Error('boom');
    });
    bus.subscribe('snapshot.updated', async () => {
      await Promise.resolve();
      throw new Error('async boom');
    });
    bus.subscribe('snapshot.updated', (event) => {
      received.push(event.key);
    });

    bus.publish(snapshotUpdated('k1'));
    bus.publish(snapshotUpdated('k2'));
    await delivered();

    expect(received).toEqual(['k1', 'k2']);
  });

  it('keeps the delivery when an async error callback rejects', async () => {
    const bus = createEventBus({
      onSubscriberError: async () => {
        await Promise.resolve();
        throw new Error('the async reporter fails');
      },
    });
    const received: string[] = [];
    bus.subscribe('snapshot.updated', () => {
      throw new Error('boom');
    });
    bus.subscribe('snapshot.updated', (event) => {
      received.push(event.key);
    });

    bus.publish(snapshotUpdated('k1'));
    await delivered();

    expect(received).toEqual(['k1']);
  });

  it('does not deliver the current event to a handler that an earlier handler unsubscribes during that event', async () => {
    const { bus } = busWithErrors();
    const second: string[] = [];
    let unsubscribeSecond: () => void = () => undefined;
    bus.subscribe('snapshot.updated', () => {
      unsubscribeSecond();
    });
    unsubscribeSecond = bus.subscribe('snapshot.updated', (event) => {
      second.push(event.key);
    });

    bus.publish(snapshotUpdated('k1'));
    bus.publish(snapshotUpdated('k2'));
    await delivered();

    expect(second).toEqual([]);
  });

  it('does not report an error when a void handler returns a value that is not a promise', async () => {
    const { bus, errors } = busWithErrors();
    const received: DomainEvent[] = [];
    // `push` returns a number; TypeScript accepts it for a handler that returns `void`.
    const handler: (event: DomainEvent) => void = (event) => received.push(event);
    bus.subscribe('time.synced', handler);

    bus.publish({ type: 'time.synced' });
    await delivered();

    expect(received).toEqual([{ type: 'time.synced' }]);
    expect(errors).toEqual([]);
  });

  it('lets the event loop run timers and I/O while handlers publish events in a cycle', async () => {
    const { bus } = busWithErrors();
    const limit = 1000;
    let rounds = 0;
    let roundsWhenLoopRan: number | undefined;
    // A bounded cycle, so that a bus that blocks the event loop fails the test and does not hang.
    bus.subscribe('dashboard.changed', (event) => {
      rounds += 1;
      if (rounds < limit) bus.publish({ type: 'dashboard.activated', id: event.id });
    });
    bus.subscribe('dashboard.activated', (event) => {
      rounds += 1;
      if (rounds < limit) bus.publish(dashboardChanged(event.id));
    });

    bus.publish(dashboardChanged('d1'));
    setImmediate(() => {
      roundsWhenLoopRan = rounds;
    });
    while (rounds < limit) await nextImmediate();

    expect(roundsWhenLoopRan).toBeDefined();
    expect(roundsWhenLoopRan).toBeLessThan(10);
  });

  it('gives the thrown value to the callback as it is: the bus makes no text of it', async () => {
    const { bus, errors } = busWithErrors();
    const thrown = { secret: 'Bearer abc' };
    bus.subscribe('time.synced', () => {
      throw thrown;
    });

    bus.publish({ type: 'time.synced' });
    await delivered();

    expect(errors).toHaveLength(1);
    expect(errors[0]?.error).toBe(thrown);
  });

  it('stops the delivery to a handler after unsubscribe, and keeps the other subscribers', async () => {
    const { bus } = busWithErrors();
    const first: string[] = [];
    const second: string[] = [];
    const unsubscribe = bus.subscribe('snapshot.updated', (event) => {
      first.push(event.key);
    });
    bus.subscribe('snapshot.updated', (event) => {
      second.push(event.key);
    });

    bus.publish(snapshotUpdated('k1'));
    await delivered();
    unsubscribe();
    unsubscribe();
    bus.publish(snapshotUpdated('k2'));
    await delivered();

    expect(first).toEqual(['k1']);
    expect(second).toEqual(['k1', 'k2']);
  });

  it('subscribes the same handler two times as two subscriptions', async () => {
    const { bus } = busWithErrors();
    const keys: string[] = [];
    const handler = (event: { key: string }) => {
      keys.push(event.key);
    };
    const unsubscribeFirst = bus.subscribe('snapshot.updated', handler);
    bus.subscribe('snapshot.updated', handler);

    bus.publish(snapshotUpdated('k1'));
    await delivered();
    unsubscribeFirst();
    bus.publish(snapshotUpdated('k2'));
    await delivered();

    expect(keys).toEqual(['k1', 'k1', 'k2']);
  });

  it('accepts many subscribers of one type with no listener-limit warning', async () => {
    const warnings: Error[] = [];
    const onWarning = (warning: Error) => warnings.push(warning);
    process.on('warning', onWarning);
    try {
      const { bus } = busWithErrors();
      let count = 0;
      for (let i = 0; i < 50; i += 1) {
        bus.subscribe('snapshot.updated', () => {
          count += 1;
        });
      }

      bus.publish(snapshotUpdated('k1'));
      await delivered();

      expect(count).toBe(50);
      expect(warnings.filter((warning) => warning.name === 'MaxListenersExceededWarning')).toEqual([]);
    } finally {
      process.off('warning', onWarning);
    }
  });

  it('keeps separate instances apart: no global bus', async () => {
    const a = busWithErrors().bus;
    const b = busWithErrors().bus;
    const received: string[] = [];
    b.subscribe('snapshot.updated', (event) => {
      received.push(event.key);
    });

    a.publish(snapshotUpdated('k1'));
    await delivered();

    expect(received).toEqual([]);
  });
});
