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

  it('sends a DELETE with no body without a Content-Type, and gives undefined for its empty 204 answer', async () => {
    const seen: RequestInit[] = [];
    const client = createApiClient({
      fetch: async (_path, init) => {
        seen.push(init ?? {});
        return new Response(null, { status: 204 });
      },
    });
    expect(await client.send('DELETE', '/api/dashboards/x')).toBeUndefined();
    expect(seen[0]?.method).toBe('DELETE');
    expect(seen[0]?.headers).not.toHaveProperty('content-type');
    expect(seen[0]?.body).toBeUndefined();
  });

  it('gives the PNG of an image answer, and sends the body as JSON', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const seen: RequestInit[] = [];
    const client = createApiClient({
      fetch: async (_path, init) => {
        seen.push(init ?? {});
        return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
      },
    });
    const blob = await client.sendForImage('/api/dashboards/x/preview?profile=file', { name: 'Unsaved' });
    expect(blob.type).toBe('image/png');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(png);
    expect(seen[0]?.method).toBe('POST');
    expect(seen[0]?.headers).toMatchObject({ 'content-type': 'application/json' });
    expect(seen[0]?.body).toBe(JSON.stringify({ name: 'Unsaved' }));
  });

  it('gives the API error of an image request: an invalid dashboard and an unknown profile (400)', async () => {
    const issues = [{ path: ['widgets', 0, 'layout', 'x'], message: 'too big' }];
    const invalid = createApiClient({ fetch: respond(400, JSON.stringify({ code: 'invalid_dashboard', message: 'the dashboard is not valid', issues })) });
    await expect(invalid.sendForImage('/api/dashboards/x/preview', {})).rejects.toMatchObject({ status: 400, code: 'invalid_dashboard', issues });
    const unknown = createApiClient({ fetch: respond(400, JSON.stringify({ code: 'unknown_profile', message: 'the profile must be one of: file, hat-e' })) });
    await expect(unknown.sendForImage('/api/dashboards/x/preview?profile=lcd', {})).rejects.toMatchObject({ status: 400, code: 'unknown_profile' });
  });

  it('rejects a 2xx answer that is not an image (a proxy page) and closes its body', async () => {
    let cancelled = false;
    const page = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode('<html>')),
      cancel: () => {
        cancelled = true;
      },
    });
    const client = createApiClient({ fetch: async () => new Response(page, { status: 200, headers: { 'content-type': 'text/html' } }) });
    await expect(client.sendForImage('/api/dashboards/x/preview', {})).rejects.toMatchObject({ code: 'not_image' });
    await expect.poll(() => cancelled).toBe(true);
  });

  /** A body that stops with an error after its first bytes (the connection drops). */
  const broken = () =>
    new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode('{"co'));
        controller.error(new TypeError('network error'));
      },
    });

  it('gives an ApiError when the body stops while it is read: the status error for an error answer, a network error for a 2xx answer', async () => {
    const failed = createApiClient({ fetch: async () => new Response(broken(), { status: 500, headers: { 'content-type': 'application/json' } }) });
    await expect(failed.get('/api/health')).rejects.toMatchObject({ status: 500, code: 'http_500' });
    const ok = createApiClient({ fetch: async () => new Response(broken(), { status: 200, headers: { 'content-type': 'application/json' } }) });
    const error = await ok.get('/api/health').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: 'network' });
  });
});
