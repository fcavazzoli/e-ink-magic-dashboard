import { describe, expect, it } from 'vitest';

import { ApiError } from './api-client';
import { createResourceStore, pathsChangedBy } from './resources';

type Deferred = { path: string; resolve: (value: unknown) => void; reject: (error: unknown) => void };

const harness = () => {
  const requests: Deferred[] = [];
  const store = createResourceStore({
    load: (path) =>
      new Promise((resolve, reject) => {
        requests.push({ path, resolve, reject });
      }),
    toError: (error) => (error instanceof ApiError ? error : new ApiError(0, 'unknown', String(error))),
  });
  return { store, requests };
};

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('resource store', () => {
  it('requests a path one time for many subscribers, and shows the response', async () => {
    const { store, requests } = harness();
    store.subscribe('/api/dashboards', () => undefined);
    store.subscribe('/api/dashboards', () => undefined);
    expect(requests.map((request) => request.path)).toEqual(['/api/dashboards']);
    requests[0]?.resolve({ dashboards: [] });
    await settle();
    expect(store.get('/api/dashboards')).toEqual({ status: 'ok', data: { dashboards: [] } });
  });

  it('shows the API error of a failed request', async () => {
    const { store, requests } = harness();
    store.subscribe('/api/dashboards/x', () => undefined);
    requests[0]?.reject(new ApiError(404, 'not_found', 'no such dashboard'));
    await settle();
    expect(store.get('/api/dashboards/x')).toMatchObject({ status: 'error', error: { code: 'not_found' } });
  });

  it('after a reconnection, requests again each path that a route shows, and only those', async () => {
    const { store, requests } = harness();
    store.subscribe('/api/dashboards', () => undefined);
    const unsubscribe = store.subscribe('/api/dashboards/old', () => undefined);
    unsubscribe();
    store.subscribe('/api/display/state', () => undefined);
    for (const request of requests) request.resolve({});
    await settle();
    requests.length = 0;
    store.invalidate(pathsChangedBy('state'));
    expect(requests.map((request) => request.path).sort()).toEqual(['/api/dashboards', '/api/display/state']);
    // A route that shows the old path again requests it again: it changed while no route showed it.
    store.subscribe('/api/dashboards/old', () => undefined);
    expect(requests.map((request) => request.path)).toContain('/api/dashboards/old');
  });

  it('marks the cached data of a changed path as stale until the new response comes', async () => {
    const { store, requests } = harness();
    store.subscribe('/api/dashboards/a', () => undefined)();
    requests[0]?.resolve('old');
    await settle();
    store.invalidate(pathsChangedBy('dashboard.changed'));
    // A route that shows the path again sees the old data as stale, before and after it subscribes.
    expect(store.get('/api/dashboards/a')).toEqual({ status: 'ok', data: 'old', stale: true });
    store.subscribe('/api/dashboards/a', () => undefined);
    expect(store.get('/api/dashboards/a')).toEqual({ status: 'ok', data: 'old', stale: true });
    requests[1]?.resolve('new');
    await settle();
    expect(store.get('/api/dashboards/a')).toEqual({ status: 'ok', data: 'new' });
  });

  it('a route that comes back to a path that did not change uses the cached response', async () => {
    const { store, requests } = harness();
    store.subscribe('/api/dashboards', () => undefined)();
    requests[0]?.resolve('cached');
    await settle();
    store.subscribe('/api/dashboards', () => undefined);
    expect(requests).toHaveLength(1);
    expect(store.get('/api/dashboards')).toEqual({ status: 'ok', data: 'cached' });
  });

  it('a route that comes back to a path whose request failed requests it again, and shows the new response', async () => {
    const { store, requests } = harness();
    const unsubscribe = store.subscribe('/api/dashboards/abc', () => undefined);
    requests[0]?.reject(new ApiError(0, 'network', 'Cannot reach the server'));
    await settle();
    expect(store.get('/api/dashboards/abc')).toMatchObject({ status: 'error', error: { code: 'network' } });
    // A second subscriber while a route still shows the failed path does not request it again.
    store.subscribe('/api/dashboards/abc', () => undefined)();
    expect(requests).toHaveLength(1);
    unsubscribe();
    store.subscribe('/api/dashboards/abc', () => undefined);
    expect(requests).toHaveLength(2);
    requests[1]?.resolve({ id: 'abc' });
    await settle();
    expect(store.get('/api/dashboards/abc')).toEqual({ status: 'ok', data: { id: 'abc' } });
  });

  it('a dashboard event requests the dashboards again, a refresh event only the display state', () => {
    const { store, requests } = harness();
    store.subscribe('/api/dashboards', () => undefined);
    store.subscribe('/api/display/state', () => undefined);
    requests.length = 0;
    store.invalidate(pathsChangedBy('refresh.scheduled'));
    expect(requests.map((request) => request.path)).toEqual(['/api/display/state']);
    requests.length = 0;
    store.invalidate(pathsChangedBy('dashboard.changed'));
    expect(requests.map((request) => request.path).sort()).toEqual(['/api/dashboards', '/api/display/state']);
  });

  it('keeps the old data until the new response comes, and an older response never replaces a newer one', async () => {
    const { store, requests } = harness();
    store.subscribe('/api/dashboards', () => undefined);
    requests[0]?.resolve('first');
    await settle();
    store.invalidate(() => true);
    store.invalidate(() => true);
    expect(store.get('/api/dashboards')).toEqual({ status: 'ok', data: 'first', stale: true });
    requests[2]?.resolve('third');
    await settle();
    requests[1]?.resolve('second');
    await settle();
    expect(store.get('/api/dashboards')).toEqual({ status: 'ok', data: 'third' });
  });
});
