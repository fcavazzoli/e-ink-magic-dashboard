import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { providerOptionsFor, type ProviderEntry } from './provider-options';
import { ProviderSelect } from './provider-select';

// A fixture provider with a mandatory credential: no provider of packages/providers has one today.
const installed: ProviderEntry[] = [
  { id: 'coinbase', name: { es: 'Coinbase', en: 'Coinbase' }, auth: { kind: 'bearer', optional: false }, capabilities: ['market.quote'] },
  { id: 'mock:market.quote', name: { es: 'Ejemplo', en: 'Example market.quote (full)' }, auth: { kind: 'none' }, capabilities: ['market.quote'] },
];

const render = (props: { providers: ProviderEntry[] | null; listError?: boolean }) =>
  renderToStaticMarkup(
    <ProviderSelect
      options={providerOptionsFor('market.quote', props.providers, 'mock:market.quote')}
      value="mock:market.quote"
      disabled={false}
      listError={props.listError ?? false}
      onChange={() => undefined}
    />,
  );

describe('the provider selector', () => {
  it('shows a provider with a mandatory credential as a disabled option, and its reason as visible text', () => {
    const html = render({ providers: installed });
    expect(html).toContain('<option value="coinbase" disabled="">Coinbase (not available)</option>');
    expect(html).toContain('<li>Coinbase: Needs a sign-in token. Connections are not available yet (ADR-0006 is pending).</li>');
    expect(html).toMatch(/<optgroup label="Examples"><option value="mock:market.quote" selected="">Example market.quote \(full\)<\/option>/);
  });

  it('says when the list could not load, and still shows the examples', () => {
    const html = render({ providers: null, listError: true });
    expect(html).toContain('The editor could not read the list of providers: only the examples show.');
    expect(html).toContain('value="mock:market.quote:slow"');
    expect(html).not.toContain('<optgroup label="Providers">');
  });
});
