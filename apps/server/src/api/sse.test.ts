import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { CommandSource, ConnectionId, RedactedCommand } from '@magicdashboard/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFakeClock } from '../clock/fake-clock.js';
import { createFakeTimers } from '../clock/fake-timers.js';
import { createServer, type Server } from '../server.js';
import { toSseMessage } from './sse.js';

// The SSE stream of `/api/events` on a real local port (card 1.25).

let dataDir: string;
let server: Server | undefined;
beforeEach(async () => {
  dataDir = await nodeFs.mkdtemp(join(tmpdir(), 'api-sse-'));
});
afterEach(async () => {
  await server?.stop().catch(() => undefined);
  server = undefined;
  await nodeFs.rm(dataDir, { recursive: true, force: true });
});

const start = async (): Promise<{ server: Server; base: string }> => {
  const clock = createFakeClock({ wall: '2026-12-05T10:00:00.000Z', bootId: 'boot-sse' });
  server = await createServer({
    config: { port: 0, bindHost: '127.0.0.1', allowedHosts: ['127.0.0.1'], dataDir, profile: 'file', simulateHatE: false, python: '/usr/bin/python3', hatEFast: false, environment: 'development' },
    clock,
    timers: createFakeTimers(clock),
    random: () => 0,
    logLevel: 'silent',
  });
  await server.start();
  const address = server.address();
  if (address === null) throw new Error('the server does not listen');
  return { server, base: `http://127.0.0.1:${address.port}` };
};

/** Reads the SSE messages of one stream, one `data:` JSON line at a time. */
const openStream = async (base: string) => {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/events`, { signal: controller.signal });
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async (): Promise<Record<string, unknown>> => {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = frame.split('\n').find((line) => line.startsWith('data: '));
        if (data !== undefined) return JSON.parse(data.slice('data: '.length)) as Record<string, unknown>;
        continue;
      }
      const chunk = await reader.read();
      if (chunk.done) throw new Error('the stream ended');
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  };
  const ended = async (): Promise<boolean> => {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return true;
    }
  };
  return { response, next, ended, close: () => controller.abort() };
};

const board = {
  name: 'Prices',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [],
};

const json = (method: string, body: unknown) => ({ method, headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5173' }, body: JSON.stringify(body) });

describe('GET /api/events', () => {
  it('sends the current state first (only ids), then dashboard.changed with the id and without data after a PUT', async () => {
    const { base } = await start();
    const created = (await (await fetch(`${base}/api/dashboards`, json('POST', board))).json()) as { id: string };
    await fetch(`${base}/api/dashboards/${created.id}/activate`, json('POST', {}));

    const stream = await openStream(base);
    expect(stream.response.headers.get('content-type')).toContain('text/event-stream');
    const state = await stream.next();
    expect(state).toEqual({ type: 'state', activeDashboardId: created.id, coordinator: expect.any(String) });

    expect((await fetch(`${base}/api/dashboards/${created.id}`, json('PUT', { ...board, name: 'Renamed' }))).status).toBe(200);
    let message = await stream.next();
    while (message['type'] !== 'dashboard.changed') message = await stream.next();
    expect(message).toEqual({ type: 'dashboard.changed', id: created.id });
    stream.close();

    // A reconnection gets the current state again, first.
    const again = await openStream(base);
    expect(await again.next()).toMatchObject({ type: 'state', activeDashboardId: created.id });
    again.close();
  });

  it('stop() ends the open streams, so the server closes and does not wait for the client', async () => {
    const { server: running, base } = await start();
    const stream = await openStream(base);
    await stream.next();
    await running.stop();
    expect(await stream.ended()).toBe(true);
  });
});

describe('toSseMessage', () => {
  it('a command.issued event gives only the command type and the source, never its fields', () => {
    const command = { type: 'connection.delete', id: 'conn-1' as ConnectionId, confirmed: true } as RedactedCommand;
    const message = toSseMessage({ type: 'command.issued', command, source: 'api' as CommandSource });
    expect(message).toEqual({ type: 'command.issued', command: 'connection.delete', source: 'api' });
  });

  it('copies only the listed fields: a field that an event gets later does not go to the browser', () => {
    const event = { type: 'refresh.failed', reason: 'render_failed', error: 'stack with a secret' } as unknown as Parameters<typeof toSseMessage>[0];
    expect(toSseMessage(event)).toEqual({ type: 'refresh.failed', reason: 'render_failed' });
  });
});
