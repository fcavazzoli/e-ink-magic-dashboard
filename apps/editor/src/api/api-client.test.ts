import { describe, expect, it } from 'vitest';

import { ApiError, createApiClient } from './api-client';

const respond = (status: number, body: string) => async () => new Response(body, { status, headers: { 'content-type': 'application/json' } });

describe('API client', () => {
  it('gives the code and the message of an API error body to the user', async () => {
    const client = createApiClient({ fetch: respond(404, JSON.stringify({ code: 'not_found', message: 'no such dashboard' })) });
    const error = await client.get('/api/dashboards/x').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, code: 'not_found', message: 'no such dashboard' });
  });

  it('keeps the issues of an invalid dashboard', async () => {
    const issues = [{ path: ['name'], message: 'too long' }];
    const client = createApiClient({ fetch: respond(400, JSON.stringify({ code: 'invalid_dashboard', message: 'the dashboard is not valid', issues })) });
    await expect(client.send('PUT', '/api/dashboards/x', {})).rejects.toMatchObject({ code: 'invalid_dashboard', issues });
  });

  it('gives a status error when the error body is not JSON (a proxy page)', async () => {
    const client = createApiClient({ fetch: respond(502, '<html>Bad Gateway</html>') });
    await expect(client.get('/api/health')).rejects.toMatchObject({ status: 502, code: 'http_502' });
  });

  it('gives a network error when the server does not answer', async () => {
    const client = createApiClient({
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await expect(client.get('/api/health')).rejects.toMatchObject({ status: 0, code: 'network' });
  });

  it('sends a mutation as JSON, also with no body', async () => {
    const seen: RequestInit[] = [];
    const client = createApiClient({
      fetch: async (_path, init) => {
        seen.push(init ?? {});
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    await client.send('POST', '/api/dashboards/x/activate');
    expect(seen[0]?.headers).toMatchObject({ 'content-type': 'application/json' });
    expect(seen[0]?.body).toBeUndefined();
  });
});
