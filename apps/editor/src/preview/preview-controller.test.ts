import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/api-client';
import { createPreviewController, type ObjectUrls } from './preview-controller';

/** The `blob:` URLs that the browser has: the test sees which ones the editor did not revoke. */
const fakeUrls = () => {
  const live = new Set<string>();
  let next = 0;
  const urls: ObjectUrls = {
    create: () => {
      next += 1;
      const url = `blob:preview-${next}`;
      live.add(url);
      return url;
    },
    revoke: (url) => void live.delete(url),
  };
  return { urls, live };
};

/** A server whose answers the test sends when it wants, in any order. */
const fakeServer = () => {
  const calls: { path: string; body: unknown; resolve: (blob: Blob) => void; reject: (error: unknown) => void }[] = [];
  const client = {
    sendForImage: (path: string, body: unknown) =>
      new Promise<Blob>((resolve, reject) => {
        calls.push({ path, body, resolve, reject });
      }),
  };
  return { client, calls };
};

const png = () => new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' });

describe('the server preview of the editor', () => {
  it('sends the document to the preview of the file profile and shows the PNG; a new preview revokes the URL of the old one', async () => {
    const server = fakeServer();
    const { urls, live } = fakeUrls();
    const preview = createPreviewController({ client: server.client, urls });
    preview.attach();

    const first = preview.request('board 1', { name: 'Unsaved' }, 'file');
    expect(preview.state().request.status).toBe('loading');
    expect(server.calls[0]?.path).toBe('/api/dashboards/board%201/preview?profile=file');
    expect(server.calls[0]?.body).toEqual({ name: 'Unsaved' });
    server.calls[0]?.resolve(png());
    await first;
    const shown = preview.state().image;
    expect(shown?.body).toBe(JSON.stringify({ name: 'Unsaved' }));
    expect([...live]).toEqual([shown?.url]);

    const second = preview.request('board 1', { name: 'Changed' }, 'file');
    // The old image stays on the screen while the new one loads.
    expect(preview.state().image).toEqual(shown);
    server.calls[1]?.resolve(png());
    await second;
    expect(preview.state().image?.url).not.toBe(shown?.url);
    expect([...live]).toEqual([preview.state().image?.url]);
  });

  it('sends the HAT (E) profile in the query when the user selects it, and keeps the profile with the image', async () => {
    const server = fakeServer();
    const { urls } = fakeUrls();
    const preview = createPreviewController({ client: server.client, urls });
    preview.attach();
    const request = preview.request('b', { name: 'A' }, 'hat-e');
    expect(server.calls[0]?.path).toBe('/api/dashboards/b/preview?profile=hat-e');
    server.calls[0]?.resolve(png());
    await request;
    expect(preview.state().image?.profile).toBe('hat-e');
  });

  it('an older answer never replaces a newer one, and makes no URL', async () => {
    const server = fakeServer();
    const { urls, live } = fakeUrls();
    const preview = createPreviewController({ client: server.client, urls });
    preview.attach();
    const older = preview.request('b', { name: 'Older' }, 'file');
    const newer = preview.request('b', { name: 'Newer' }, 'file');
    server.calls[1]?.resolve(png());
    await newer;
    server.calls[0]?.resolve(png());
    await older;
    expect(preview.state().image?.body).toBe(JSON.stringify({ name: 'Newer' }));
    expect(live.size).toBe(1);
  });

  it('shows the API error of the server (a 400 of an invalid dashboard) and keeps the last image', async () => {
    const server = fakeServer();
    const { urls } = fakeUrls();
    const preview = createPreviewController({ client: server.client, urls });
    preview.attach();
    const ok = preview.request('b', { name: 'A' }, 'file');
    server.calls[0]?.resolve(png());
    await ok;
    const image = preview.state().image;
    const failed = preview.request('b', { name: '' }, 'file');
    server.calls[1]?.reject(new ApiError(400, 'invalid_dashboard', 'the dashboard is not valid'));
    await failed;
    expect(preview.state()).toEqual({ image, request: { status: 'error', error: expect.objectContaining({ status: 400, code: 'invalid_dashboard' }), body: JSON.stringify({ name: '' }), profile: 'file' } });
  });

  it('when the panel closes, it revokes the URL, and an answer that comes later makes no URL', async () => {
    const server = fakeServer();
    const { urls, live } = fakeUrls();
    const preview = createPreviewController({ client: server.client, urls });
    const close = preview.attach();
    const ok = preview.request('b', { name: 'A' }, 'file');
    server.calls[0]?.resolve(png());
    await ok;
    expect(live.size).toBe(1);
    const late = preview.request('b', { name: 'B' }, 'file');
    close();
    expect(live.size).toBe(0);
    expect(preview.state().image).toBeNull();
    server.calls[1]?.resolve(png());
    await late;
    expect(live.size).toBe(0);
    expect(preview.state().image).toBeNull();
  });

  it('a close and a new open (React StrictMode) keep the panel working', async () => {
    const server = fakeServer();
    const { urls, live } = fakeUrls();
    const preview = createPreviewController({ client: server.client, urls });
    preview.attach()();
    preview.attach();
    const ok = preview.request('b', { name: 'A' }, 'file');
    server.calls[0]?.resolve(png());
    await ok;
    expect(live.size).toBe(1);
    expect(preview.state().image).not.toBeNull();
  });
});
