import { describe, expect, it } from 'vitest';
import type { DashboardId } from '@magicdashboard/types';

import { createEventBus } from './event-bus.js';
import { publishDelivered } from './publish-delivered.js';

describe('publishDelivered', () => {
  it('resolves only after the earlier subscribers got the event (the bus delivers on the next tick)', async () => {
    const bus = createEventBus({ onSubscriberError: () => undefined });
    const seen: string[] = [];
    bus.subscribe('dashboard.changed', (event) => void seen.push(event.id));
    await publishDelivered(bus, { type: 'dashboard.changed', id: 'a' as DashboardId });
    expect(seen).toEqual(['a']);
  });
});
