import { describe, expect, it } from 'vitest';
import { serializeRequest } from './request-serializer.js';

const SECRET = 'wifi-psk-9f2c';

describe('serializeRequest', () => {
  it('gives only the allowed fields: no body, no credential header, no query value', () => {
    const out = serializeRequest({
      id: 12,
      method: 'PUT',
      url: `/api/network/wifi?psk=${SECRET}`,
      socket: { remoteAddress: '10.0.0.5' },
      headers: {
        origin: `http://u:${SECRET}@editor.local:5173`,
        'content-length': '42',
        authorization: `Basic ${SECRET}`,
        'proxy-authorization': SECRET,
        'x-api-key': SECRET,
      },
      body: { ssid: 'home', psk: SECRET },
    });

    expect(out).toEqual({
      id: 12,
      method: 'PUT',
      url: '/api/network/wifi?psk=[REDACTED]',
      remoteAddress: '10.0.0.5',
      headers: { origin: 'http://editor.local:5173', 'content-length': '42' },
    });
  });

  it('keeps the remote address of a request that is already a plain object', () => {
    expect(serializeRequest({ method: 'GET', url: '/x', remoteAddress: '1.2.3.4' })).toEqual({
      method: 'GET',
      url: '/x',
      remoteAddress: '1.2.3.4',
    });
  });

  it('accepts a request with no optional field', () => {
    expect(serializeRequest({})).toEqual({});
  });
});
