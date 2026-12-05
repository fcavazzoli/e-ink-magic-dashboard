import { describe, expect, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import { bindingSchema } from '@magicdashboard/types';
import { apiKey, defineProviderManifest, mockManifests, mockProviderId, noAuth, z } from './index.js';

const valid = {
  id: 'coingecko',
  name: { es: 'CoinGecko', en: 'CoinGecko' },
  auth: noAuth(),
  configSchema: z.object({}),
  hosts: ['api.coingecko.com'],
  quota: { perMinute: 30, perMonth: 10_000 },
  provides: [marketQuote],
};

describe('defineProviderManifest', () => {
  it('accepts a valid manifest and brands the id', () => {
    expect(defineProviderManifest(valid).id).toBe('coingecko');
  });

  it.each(['manifest', 'mock:market.quote', 'CoinGecko', 'coin_gecko', '', '-x'])('rejects the id "%s"', (id) => {
    expect(() => defineProviderManifest({ ...valid, id })).toThrow(RangeError);
  });

  it.each(['https://api.coingecko.com', 'api.coingecko.com:443', 'api.coingecko.com/v3', '*.coingecko.com', '1.2.3.4', 'localhost', 'API.coingecko.com'])(
    'rejects the host "%s"',
    (host) => {
      expect(() => defineProviderManifest({ ...valid, hosts: [host] })).toThrow(RangeError);
    },
  );

  it.each([{ perMinute: 0 }, { perMonth: 1.5 }, { perMinute: -1 }])('rejects the quota %o', (quota) => {
    expect(() => defineProviderManifest({ ...valid, quota })).toThrow(RangeError);
  });

  it('rejects a manifest without capabilities or with a repeated capability', () => {
    expect(() => defineProviderManifest({ ...valid, provides: [] })).toThrow(RangeError);
    expect(() => defineProviderManifest({ ...valid, provides: [marketQuote, marketQuote] })).toThrow(RangeError);
  });

  it('a later change to the input arrays does not change the manifest', () => {
    const hosts = ['api.coingecko.com'];
    const manifest = defineProviderManifest({ ...valid, hosts });
    hosts.push('evil.example.com');
    expect(manifest.hosts).toEqual(['api.coingecko.com']);
  });
});

describe('apiKey', () => {
  it.each(['x-api-key: 1', 'a b', ''])('rejects the name "%s"', (name) => {
    expect(() => apiKey({ in: 'header', name })).toThrow(RangeError);
  });

  it('is required unless it says optional', () => {
    expect(apiKey({ in: 'query', name: 'key' })).toMatchObject({ optional: false });
    expect(apiKey({ in: 'header', name: 'x-cg-demo-api-key', optional: true })).toMatchObject({ optional: true });
  });
});

describe('mock manifests', () => {
  it('gives four mock providers for each capability, with the ids of ADR-0018', () => {
    expect(mockManifests([marketQuote]).map((m) => m.id)).toEqual([
      'mock:market.quote',
      'mock:market.quote:minimal',
      'mock:market.quote:error',
      'mock:market.quote:slow',
    ]);
  });

  it('a mock manifest provides only its capability and has no host and no auth', () => {
    for (const manifest of mockManifests([marketQuote])) {
      expect(manifest.provides.map((cap) => cap.id)).toEqual(['market.quote']);
      expect(manifest.hosts).toEqual([]);
      expect(manifest.auth).toEqual({ kind: 'none' });
    }
  });

  it('each mock id is a valid provider id of a dashboard binding', () => {
    for (const manifest of mockManifests([marketQuote])) {
      expect(bindingSchema.safeParse({ providerId: manifest.id, query: { symbol: 'BTC' } }).success).toBe(true);
    }
  });

  it('the full variant has no suffix', () => {
    expect(mockProviderId('market.quote')).toBe('mock:market.quote');
  });
});
