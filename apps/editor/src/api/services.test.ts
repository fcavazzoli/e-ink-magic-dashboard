import { describe, expect, it } from 'vitest';

import type { EventSourceLike, StreamTimers } from './event-stream';
import { fakeTimers } from './fake-timers.test-helper';
import { SNAPSHOT_COALESCE_MS, createEditorServices } from './services';

class FakeEventSource implements EventSourceLike {
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  close() {
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  send(message: unknown) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(message) }));
  }
  /** A network error: the browser connects again by itself, and the server sends `state` again. */
  drop() {
    this.readyState = 0;
    this.onerror?.(new Event('error'));
  }
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const harness = (answer: (path: string) => Response, timers: StreamTimers = { setTimeout: () => undefined, clearTimeout: () => undefined }) => {
  const requested: string[] = [];
  const sources: FakeEventSource[] = [];
  const services = createEditorServices({
    fetch: (async (input: RequestInfo | URL) => {
      const path = String(input);
      requested.push(path);
      return answer(path);
    }) as typeof fetch,
    createEventSource: () => {
      const source = new FakeEventSource();
      sources.push(source);
      return source;
    },
    timers,
  });
  return { services, requested, sources };
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('editor services', () => {
  it('a page load requests each shown path one time: the first state message does not request them again', async () => {
    const { services, requested, sources } = harness(() => json({}));
    services.resources.subscribe('/api/dashboards', () => undefined);
    services.resources.subscribe('/api/display/state', () => undefined);
    services.start();
    sources[0]?.open();
    sources[0]?.send({ type: 'state', activeDashboardId: null, coordinator: 'IDLE' });
    await settle();
    expect(requested.sort()).toEqual(['/api/dashboards', '/api/display/state']);
  });

  it('the first state message requests again only a path whose request failed', async () => {
    const { services, requested, sources } = harness((path) => (path === '/api/display/state' ? json({ code: 'unavailable', message: 'stopping' }, 503) : json({})));
    services.resources.subscribe('/api/dashboards', () => undefined);
    services.resources.subscribe('/api/display/state', () => undefined);
    await settle();
    requested.length = 0;
    services.start();
    sources[0]?.open();
    sources[0]?.send({ type: 'state', activeDashboardId: null, coordinator: 'IDLE' });
    expect(requested).toEqual(['/api/display/state']);
  });

  it('after a reconnection, the state message requests again each shown path', async () => {
    const { services, requested, sources } = harness(() => json({}));
    services.resources.subscribe('/api/dashboards', () => undefined);
    services.start();
    sources[0]?.open();
    sources[0]?.send({ type: 'state', activeDashboardId: null, coordinator: 'IDLE' });
    await settle();
    requested.length = 0;
    sources[0]?.drop();
    sources[0]?.open();
    sources[0]?.send({ type: 'state', activeDashboardId: null, coordinator: 'IDLE' });
    expect(requested).toEqual(['/api/dashboards']);
  });

  it('snapshot messages in a short time request the data of the dashboard one time, after the coalescing wait', async () => {
    const timers = fakeTimers();
    const { services, requested, sources } = harness(() => json({}), timers);
    const dataPath = '/api/dashboards/d-1/data';
    services.resources.subscribe(dataPath, () => undefined);
    services.resources.subscribe('/api/dashboards', () => undefined);
    services.start();
    sources[0]?.open();
    sources[0]?.send({ type: 'state', activeDashboardId: null, coordinator: 'IDLE' });
    await settle();
    requested.length = 0;
    sources[0]?.send({ type: 'snapshot.updated', key: 'a' });
    sources[0]?.send({ type: 'snapshot.stale', key: 'b' });
    sources[0]?.send({ type: 'snapshot.updated', key: 'c' });
    expect(requested).toEqual([]);
    timers.advance(SNAPSHOT_COALESCE_MS);
    expect(requested).toEqual([dataPath]);
    // A later message starts a new wait.
    sources[0]?.send({ type: 'snapshot.updated', key: 'a' });
    timers.advance(SNAPSHOT_COALESCE_MS);
    expect(requested).toEqual([dataPath, dataPath]);
  });
});
