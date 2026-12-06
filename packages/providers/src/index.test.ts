import { describe, expect, it } from 'vitest';
import { testProviderRegistry } from '@magicdashboard/plugin-testing';
import { providers } from './index.js';

describe('the provider registry', () => {
  it('lists the providers in alphabetical order of the id, each id once', () => {
    const ids = providers.map((provider) => provider.manifest.id);
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('the plugin check (card 1.35)', () => {
  it('has no provider removed, no capability removed from provides, and a snapshot equal to the registry', async () => {
    expect(await testProviderRegistry(providers)).toEqual([]);
  });
});
