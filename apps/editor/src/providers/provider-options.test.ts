import { describe, expect, it } from 'vitest';

import { providerOptionsFor, type ProviderEntry } from './provider-options';

const entry = (id: string, capabilities: string[], auth: ProviderEntry['auth'] = { kind: 'none' }, en = id): ProviderEntry => ({
  id,
  name: { es: en, en },
  auth,
  capabilities,
});

// As `GET /api/providers` of the server: the mocks of each capability, the system provider and
// two providers with a credential (fixtures: no provider of packages/providers has one today).
const installed: ProviderEntry[] = [
  entry('mock:market.quote', ['market.quote'], { kind: 'none' }, 'Example market.quote (full)'),
  entry('mock:market.quote:minimal', ['market.quote'], { kind: 'none' }, 'Example market.quote (minimal)'),
  entry('mock:market.quote:error', ['market.quote'], { kind: 'none' }, 'Example market.quote (error)'),
  entry('mock:market.quote:slow', ['market.quote'], { kind: 'none' }, 'Example market.quote (slow)'),
  entry('mock:device.info', ['device.info']),
  entry('system', ['device.info'], { kind: 'none' }, 'System'),
  entry('coinbase', ['market.quote'], { kind: 'bearer', optional: false }, 'Coinbase'),
  entry('coingecko', ['market.quote'], { kind: 'apiKey', optional: true }, 'CoinGecko'),
  entry('github', ['code.activity'], { kind: 'apiKey', optional: false }, 'GitHub'),
];

const ids = (options: { id: string }[]) => options.map((option) => option.id);

describe('the provider choices of a slot', () => {
  it('are only the providers that provide the capability of the slot, and always its four mocks', () => {
    const options = providerOptionsFor('market.quote', installed, 'mock:market.quote');
    expect(ids(options)).toEqual(['coinbase', 'coingecko', 'mock:market.quote', 'mock:market.quote:minimal', 'mock:market.quote:error', 'mock:market.quote:slow']);
    expect(options.find((option) => option.id === 'mock:market.quote:minimal')).toMatchObject({ group: 'examples', label: 'Example market.quote (minimal)' });
  });

  it('show the system provider for device.info, not for market.quote', () => {
    expect(ids(providerOptionsFor('device.info', installed, 'system'))).toContain('system');
    expect(ids(providerOptionsFor('market.quote', installed, 'mock:market.quote'))).not.toContain('system');
  });

  it('disable a provider whose credential is mandatory, with the reason, while connections wait for ADR-0006', () => {
    const options = providerOptionsFor('market.quote', installed, 'mock:market.quote');
    expect(options.find((option) => option.id === 'coinbase')?.disabledReason).toBe('Needs a sign-in token. Connections are not available yet (ADR-0006 is pending).');
    expect(providerOptionsFor('code.activity', installed, 'mock:code.activity').find((option) => option.id === 'github')?.disabledReason).toBe(
      'Needs an API key. Connections are not available yet (ADR-0006 is pending).',
    );
  });

  it('keep enabled a provider whose credential is optional, and the mocks', () => {
    const options = providerOptionsFor('market.quote', installed, 'mock:market.quote');
    expect(options.filter((option) => option.disabledReason === null).map((option) => option.id)).toEqual([
      'coingecko',
      'mock:market.quote',
      'mock:market.quote:minimal',
      'mock:market.quote:error',
      'mock:market.quote:slow',
    ]);
  });

  it('show the four mocks also while the list loads or when it could not load', () => {
    expect(ids(providerOptionsFor('weather.current', null, 'mock:weather.current'))).toEqual([
      'mock:weather.current',
      'mock:weather.current:minimal',
      'mock:weather.current:error',
      'mock:weather.current:slow',
    ]);
  });

  it('show the current provider when the server does not have it, disabled with the reason, so the selector shows the real binding', () => {
    const options = providerOptionsFor('market.quote', installed, 'removed-provider');
    expect(options[0]).toEqual({ id: 'removed-provider', label: 'removed-provider', group: 'providers', disabledReason: 'Not available: the server has no such provider for this data.' });
    // A provider of a different capability is also not a choice for this slot.
    expect(providerOptionsFor('market.quote', installed, 'system')[0]?.disabledReason).not.toBeNull();
    // While the list loads, the editor does not know yet.
    expect(providerOptionsFor('device.info', null, 'system')[0]).toMatchObject({ id: 'system', disabledReason: null });
  });
});
