import { describe, expect, it } from 'vitest';

import { FIRST_RETRY_MS, MAX_RETRY_MS, openEventStream, type EventSourceLike, type StreamMessage } from './event-stream';

class FakeEventSource implements EventSourceLike {
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closedByClient = false;
  close() {
    this.closedByClient = true;
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  send(data: string) {
    this.onmessage?.(new MessageEvent('message', { data }));
  }
  /** A network error: the browser tries again by itself (`CONNECTING`). */
  drop() {
    this.readyState = 0;
    this.onerror?.(new Event('error'));
  }
  /** A response that is not an event stream (503, 429, 502): the browser gives up (`CLOSED`). */
  refuse() {
    this.readyState = 2;
    this.onerror?.(new Event('error'));
  }
}

const harness = () => {
  const sources: FakeEventSource[] = [];
  const pending: { callback: () => void; ms: number }[] = [];
  const messages: StreamMessage[] = [];
  const stream = openEventStream({
    url: '/api/events',
    createEventSource: () => {
      const source = new FakeEventSource();
      sources.push(source);
      return source;
    },
    timers: {
      setTimeout: (callback, ms) => {
        const entry = { callback, ms };
        pending.push(entry);
        return entry;
      },
      clearTimeout: (handle) => {
        const index = pending.indexOf(handle as (typeof pending)[number]);
        if (index >= 0) pending.splice(index, 1);
      },
    },
    onMessage: (message) => messages.push(message),
  });
  const runTimer = () => {
    const next = pending.shift();
    if (next === undefined) throw new Error('no timer');
    next.callback();
    return next.ms;
  };
  return { stream, sources, pending, messages, runTimer, latest: () => sources[sources.length - 1] as FakeEventSource };
};

describe('event stream', () => {
  it('gives each message of the server to the editor, and ignores a line that is not a message', () => {
    const h = harness();
    h.latest().open();
    h.latest().send('{"type":"state","activeDashboardId":"a"}');
    h.latest().send('not json');
    h.latest().send('{"id":"no type"}');
    h.latest().send('{"type":"dashboard.changed","id":"a"}');
    expect(h.messages.map((message) => message.type)).toEqual(['state', 'dashboard.changed']);
  });

  it('shows "reconnecting" after a network error and lets the browser try again', () => {
    const h = harness();
    h.latest().open();
    h.latest().drop();
    expect(h.stream.status()).toBe('reconnecting');
    expect(h.pending).toHaveLength(0);
    h.latest().open();
    expect(h.stream.status()).toBe('open');
    expect(h.sources).toHaveLength(1);
  });

  it('opens a new stream when the server refuses the stream (a restart), with a wait that doubles up to 30 s', () => {
    const h = harness();
    h.latest().open();
    const waits: number[] = [];
    for (let attempt = 0; attempt < 7; attempt += 1) {
      h.latest().refuse();
      expect(h.latest().closedByClient).toBe(true);
      waits.push(h.runTimer());
    }
    expect(waits).toEqual([FIRST_RETRY_MS, 2000, 4000, 8000, 16_000, MAX_RETRY_MS, MAX_RETRY_MS]);
    expect(h.sources).toHaveLength(8);
    h.latest().open();
    expect(h.stream.status()).toBe('open');
    // After a successful connection, the wait starts again at 1 s.
    h.latest().refuse();
    expect(h.runTimer()).toBe(FIRST_RETRY_MS);
  });

  it('stops trying after close()', () => {
    const h = harness();
    h.latest().refuse();
    h.stream.close();
    expect(h.pending).toHaveLength(0);
  });
});
