import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { providerOptionsFor, type ProviderEntry } from './provider-options';
import { ProviderSelect } from './provider-select';

// A fixture provider with a mandatory credential: no provider of packages/providers has one today.
const installed: ProviderEntry[] = [
  { id: 'coinbase', name: { es: 'Coinbase', en: 'Coinbase' }, auth: { kind: 'bearer', optional: false }, capabilities: ['market.quote'] },
  { id: 'mock:market.quote', name: { es: 'Ejemplo', en: 'Example market.quote (full)' }, auth: { kind: 'none' }, capabilities: ['market.quote'] },
];

const render = (props: { providers: ProviderEntry[] | null; listError?: boolean; value?: string }) =>
  renderToStaticMarkup(
    <ProviderSelect
      options={providerOptionsFor('market.quote', props.providers, props.value ?? 'mock:market.quote')}
      value={props.value ?? 'mock:market.quote'}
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
  });

  it('offers the examples as one option, and their variants as radio buttons', () => {
    const html = render({ providers: installed, value: 'mock:market.quote:error' });
    expect(html).toContain('<option value="mock:market.quote" selected="">Example data</option>');
    expect(html).not.toContain('<option value="mock:market.quote:error"');
    expect(html).toContain('role="radiogroup" aria-label="Example data"');
    expect(html.match(/type="radio"/g)).toHaveLength(4);
    expect(html).toMatch(/<label class="segment segment-checked"[^>]*><input type="radio"[^>]* checked=""[^>]*value="mock:market.quote:error"\/><span>Error<\/span>/);
    expect(html).toContain('<span>Full</span><');
  });

  it('shows no variants when the binding uses a real provider', () => {
    const open: ProviderEntry[] = [{ id: 'yahoo-finance', name: { es: 'Yahoo Finance', en: 'Yahoo Finance' }, auth: { kind: 'none' }, capabilities: ['market.quote'] }];
    const html = render({ providers: open, value: 'yahoo-finance' });
    expect(html).toContain('<option value="yahoo-finance" selected="">Yahoo Finance</option>');
    expect(html).toContain('<option value="mock:market.quote">Example data</option>');
    expect(html).not.toContain('radiogroup');
  });

  it('says when the list could not load, and still shows the examples', () => {
    const html = render({ providers: null, listError: true });
    expect(html).toContain('The editor could not read the list of providers: only the examples show.');
    expect(html).toContain('Example data');
    expect(html).toContain('value="mock:market.quote:slow"');
    expect(html).not.toContain('<optgroup label="Providers">');
  });
});
