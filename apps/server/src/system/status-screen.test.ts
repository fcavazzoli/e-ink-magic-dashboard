import type { DashboardId, DomainEvent } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { createEventBus } from '../bus/event-bus.js';
import { createFakeClock } from '../clock/fake-clock.js';
import { createFakeTimers } from '../clock/fake-timers.js';
import { STATUS_DASHBOARD_ID, STATUS_SCREEN_MS, createStatusScreen } from './status-screen.js';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const flush = async () => {
  for (let i = 0; i < 3; i++) await tick();
};

const setup = (active: string | null = 'a') => {
  const clock = createFakeClock();
  const timers = createFakeTimers(clock);
  const bus = createEventBus({
    onSubscriberError: ({ error }) => {
      throw error;
    },
  });
  const state = { active: active as DashboardId | null };
  const screen = createStatusScreen({ bus, timers, activeDashboardId: () => state.active });
  const events: DomainEvent[] = [];
  for (const type of ['dashboard.activated', 'dashboard.deleted'] as const) bus.subscribe(type, (event) => void events.push(event));
  screen.start();
  return { timers, bus, state, screen, events };
};

describe('status screen (device.showStatus, card 1.26)', () => {
  it('shows the status dashboard without a change of the settings, then goes back to the previous one after 10 min', async () => {
    const s = setup('a');
    s.screen.show();
    await flush();
    expect(s.events).toEqual([{ type: 'dashboard.activated', id: STATUS_DASHBOARD_ID }]);
    expect(s.screen.activeId()).toBe(STATUS_DASHBOARD_ID);
    expect(s.screen.list().map((dashboard) => dashboard.id)).toEqual([STATUS_DASHBOARD_ID]);

    s.timers.advance(STATUS_SCREEN_MS - 1);
    await flush();
    expect(s.events).toHaveLength(1);
    s.timers.advance(1);
    await flush();
    expect(s.events.at(-1)).toEqual({ type: 'dashboard.activated', id: 'a' });
    expect(s.screen.activeId()).toBeNull();
    expect(s.screen.list()).toEqual([]);
  });

  it('goes back at the next refresh request, before the 10 min, and the timer does nothing after', async () => {
    const s = setup('a');
    s.screen.show();
    await flush();
    s.bus.publish({ type: 'refresh.requested', force: true });
    await flush();
    expect(s.events.at(-1)).toEqual({ type: 'dashboard.activated', id: 'a' });
    s.timers.advance(STATUS_SCREEN_MS);
    await flush();
    expect(s.events).toHaveLength(2);
  });

  it('a show before start does not block the return at a later refresh request', async () => {
    const s = setup('a');
    s.screen.stop();
    s.screen.show();
    await flush();
    s.screen.start();
    s.screen.show();
    await flush();
    s.bus.publish({ type: 'refresh.requested', force: true });
    await flush();
    expect(s.screen.activeId()).toBeNull();
    expect(s.events.at(-1)).toEqual({ type: 'dashboard.activated', id: 'a' });
  });

  it('a refresh request published before showStatus does not end it', async () => {
    const s = setup('a');
    s.bus.publish({ type: 'refresh.requested', force: true });
    s.screen.show();
    await flush();
    expect(s.screen.activeId()).toBe(STATUS_DASHBOARD_ID);
    expect(s.events).toEqual([{ type: 'dashboard.activated', id: STATUS_DASHBOARD_ID }]);
  });

  it('another dashboard activation ends it with no event, and the timer does nothing after', async () => {
    const s = setup('a');
    s.screen.show();
    await flush();
    s.state.active = 'b' as DashboardId;
    s.bus.publish({ type: 'dashboard.activated', id: 'b' as DashboardId });
    await flush();
    expect(s.screen.activeId()).toBeNull();
    s.timers.advance(STATUS_SCREEN_MS);
    await flush();
    expect(s.events).toEqual([
      { type: 'dashboard.activated', id: STATUS_DASHBOARD_ID },
      { type: 'dashboard.activated', id: 'b' },
    ]);
  });

  it('an activation published just before showStatus does not end it', async () => {
    const s = setup('a');
    s.bus.publish({ type: 'dashboard.activated', id: 'b' as DashboardId });
    s.screen.show();
    await flush();
    expect(s.screen.activeId()).toBe(STATUS_DASHBOARD_ID);
  });

  it('a second showStatus starts the 10 min again and still goes back to the dashboard of the settings', async () => {
    const s = setup('a');
    s.screen.show();
    await flush();
    s.timers.advance(STATUS_SCREEN_MS - 60_000);
    s.screen.show();
    await flush();
    s.timers.advance(STATUS_SCREEN_MS - 1);
    await flush();
    expect(s.screen.activeId()).toBe(STATUS_DASHBOARD_ID);
    s.timers.advance(1);
    await flush();
    expect(s.events.at(-1)).toEqual({ type: 'dashboard.activated', id: 'a' });
  });

  it('with no active dashboard in the settings, it goes back with `dashboard.deleted` of the status dashboard', async () => {
    const s = setup(null);
    s.screen.show();
    await flush();
    s.bus.publish({ type: 'refresh.requested', force: true });
    await flush();
    expect(s.events.at(-1)).toEqual({ type: 'dashboard.deleted', id: STATUS_DASHBOARD_ID });
  });

  it('stop() cancels the timer', async () => {
    const s = setup('a');
    s.screen.show();
    await flush();
    s.screen.stop();
    s.timers.advance(STATUS_SCREEN_MS);
    await flush();
    expect(s.events).toHaveLength(1);
  });
});
