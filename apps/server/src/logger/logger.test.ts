import type { DashboardId } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';
import { createEventBus } from '../bus/event-bus.js';
import { createFakeClock } from '../clock/fake-clock.js';
import { createLogger, type Logger } from './logger.js';
import { createSubscriberErrorReporter } from './subscriber-errors.js';

const SECRET = 'tok-s3cr3t-logger-9f2c';

/** A real pino logger that writes to memory. */
function memoryLogger(options: { sensitiveKeys?: string[] } = {}) {
  const chunks: string[] = [];
  const logger = createLogger({
    clock: createFakeClock({ wall: '2026-12-05T10:00:00.000Z' }),
    level: 'trace',
    destination: { write: (chunk: string) => void chunks.push(chunk) },
    ...options,
  });
  const output = () => chunks.join('');
  const lines = () =>
    output()
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { logger, output, lines };
}

const httpError = () =>
  new Error(`GET https://api.github.com/user?access_token=${SECRET} failed with 401`, {
    cause: Object.assign(new Error('unauthorized'), {
      request: { headers: { Authorization: `Bearer ${SECRET}`, Accept: 'application/json' } },
      response: { status: 401, body: { message: 'Bad credentials', token: SECRET } },
    }),
  });

describe('logger', () => {
  it('writes one JSON line for each call, with the time of the injected clock', () => {
    const { logger, lines } = memoryLogger();
    logger.info({ dashboardId: 'd-1' }, 'dashboard activated');

    expect(lines()).toEqual([
      expect.objectContaining({ level: 30, time: '2026-12-05T10:00:00.000Z', dashboardId: 'd-1', msg: 'dashboard activated' }),
    ]);
  });

  it('gives the bindings of a child logger to each line of the child (job id, render id)', () => {
    const { logger, lines } = memoryLogger();
    const job = logger.child({ jobId: 'job-7' });
    const render = job.child({ renderId: 'r-3' });
    job.info('request started');
    render.warn({ ms: 900 }, 'slow render');
    logger.info('no ids');

    expect(lines().map(({ jobId, renderId }) => ({ jobId, renderId }))).toEqual([
      { jobId: 'job-7', renderId: undefined },
      { jobId: 'job-7', renderId: 'r-3' },
      { jobId: undefined, renderId: undefined },
    ]);
  });

  it('redacts an error with an Authorization header and a credential field (also in its cause)', () => {
    const { logger, output, lines } = memoryLogger();
    logger.error({ err: httpError() }, 'provider request failed');

    expect(output()).not.toContain(SECRET);
    expect(lines()[0]).toMatchObject({
      msg: 'provider request failed',
      err: { type: 'Error', cause: { request: { headers: { Authorization: '[REDACTED]' } } } },
    });
  });

  it('redacts an error given as the only argument, also the message of the line', () => {
    const { logger, output, lines } = memoryLogger();
    logger.error(httpError());

    expect(output()).not.toContain(SECRET);
    expect(lines()[0]?.['msg']).toBe('GET https://api.github.com/user?access_token=[REDACTED] failed with 401');
  });

  it('keeps the format values of the message when an error is the first argument', () => {
    const { logger, output, lines } = memoryLogger();
    logger.error(new Error('boom'), 'failed for %s with %s', 'job-9', `token=${SECRET}`);

    expect(output()).not.toContain(SECRET);
    expect(lines()[0]?.['msg']).toBe('failed for job-9 with token=[REDACTED]');
  });

  it('does not throw for an error whose message is not a string, and logs the line', () => {
    const { logger, lines } = memoryLogger();
    logger.info({ err: Object.assign(new Error('m'), { message: 5 }) }, 'odd error');

    expect(lines()[0]).toMatchObject({ msg: 'odd error', err: { message: 5 } });
  });

  it('redacts credentials in the message, in nested fields and in child bindings', () => {
    const { logger, output } = memoryLogger();
    logger.info(`retry https://u:${SECRET}@example.com/x`);
    logger.info({ provider: { config: { headers: { 'x-api-key': SECRET } } } }, 'config read');
    logger.child({ connection: { refresh_token: SECRET } }).info('connected');
    logger.warn(`retry with api_key=${SECRET} and X-Api-Key: ${SECRET}`);
    logger.child({ req: { url: '/api/network/wifi', body: { psk: SECRET }, headers: { cookie: SECRET } } }).info('child');

    expect(output()).not.toContain(SECRET);
  });

  it('redacts a key name that the composition root adds (an apiKey name of a provider manifest)', () => {
    const { logger, output } = memoryLogger({ sensitiveKeys: ['appid'] });
    logger.warn({ query: { appid: SECRET, city: 'Rome' } }, 'quota low');

    expect(output()).not.toContain(SECRET);
    expect(output()).toContain('Rome');
  });

  it('does not change the fields of the caller', () => {
    const { logger } = memoryLogger();
    const fields = { auth: { password: SECRET } };
    logger.info(fields, 'login');
    expect(fields.auth.password).toBe(SECRET);
  });
});

describe('logger and HTTP requests', () => {
  const request = (url: string, body: unknown) => ({
    id: 'req-1',
    method: 'POST',
    url,
    ip: '192.168.1.20',
    headers: {
      host: 'magicdashboard.local',
      'content-type': 'application/json',
      authorization: `Bearer ${SECRET}`,
      cookie: `session=${SECRET}`,
    },
    body,
  });

  it.each([
    ['/connections', { token: SECRET }],
    ['/network/wifi', { ssid: 'home', psk: SECRET }],
    ['/api/network/wifi', { ssid: 'home', psk: SECRET }],
    [`/api/connections/github?token=${SECRET}`, { clientSecret: SECRET }],
  ])('logs a request to %s without a body and without credentials', (url, body) => {
    const { logger, output, lines } = memoryLogger();
    logger.info({ req: request(url, body) }, 'incoming request');

    expect(output()).not.toContain(SECRET);
    expect(output()).not.toContain('home');
    const req = lines()[0]?.['req'] as Record<string, unknown>;
    expect(req).not.toHaveProperty('body');
    expect(req).toMatchObject({ id: 'req-1', method: 'POST', remoteAddress: '192.168.1.20' });
    expect(req['headers']).toEqual({ host: 'magicdashboard.local', 'content-type': 'application/json' });
  });

  it('logs only the status code of a response', () => {
    const { logger, lines } = memoryLogger();
    logger.info({ res: { statusCode: 204, headers: { 'set-cookie': SECRET } }, responseTime: 3 }, 'request completed');
    expect(lines()[0]).toMatchObject({ res: { statusCode: 204 }, responseTime: 3 });
    expect(JSON.stringify(lines())).not.toContain(SECRET);
  });

  it('keeps a req or a res that is not an object, redacted', () => {
    const { logger, lines } = memoryLogger();
    logger.info({ req: `GET /x?token=${SECRET}`, res: 'timeout' }, 'string req');
    expect(lines()[0]).toMatchObject({ req: 'GET /x?token=[REDACTED]', res: 'timeout' });
  });
});

describe('logger and the event bus', () => {
  const delivered = async () => {
    for (let i = 0; i < 10; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
  };

  it('logs a subscriber error of the bus with the event type and without the credentials', async () => {
    const { logger, output, lines } = memoryLogger();
    const bus = createEventBus({ onSubscriberError: createSubscriberErrorReporter(logger) });
    bus.subscribe('dashboard.changed', () => {
      throw httpError();
    });
    bus.subscribe('dashboard.changed', async () => {
      throw `psk=${SECRET}`;
    });

    bus.publish({ type: 'dashboard.changed', id: 'd-1' as DashboardId });
    await delivered();

    expect(output()).not.toContain(SECRET);
    expect(lines()).toEqual([
      expect.objectContaining({ level: 50, eventType: 'dashboard.changed', msg: 'event subscriber failed' }),
      expect.objectContaining({ eventType: 'dashboard.changed', err: 'psk=[REDACTED]' }),
    ]);
  });

  it('does not throw when the logger fails', () => {
    const failing = { error: () => { throw new Error('disk full'); } } as unknown as Logger;
    expect(() => createSubscriberErrorReporter(failing)({ eventType: 'dashboard.changed', error: new Error('x') })).not.toThrow();
  });
});
