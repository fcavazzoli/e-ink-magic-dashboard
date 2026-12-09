/**
 * The choices of the provider selector of a slot (card 1.31) [PROPOSED, ADR-0018, row "Editor
 * provider selector"]. The list comes from `GET /api/providers`: the providers that the server has
 * installed (the mock providers, the system provider and the providers of `packages/providers`),
 * so the editor offers only a provider that the server accepts on save. The response has no
 * provider runtime and no credential (ADR-0018, row "Read routes of the API").
 */

/** One provider of `GET /api/providers` (`providerCatalogEntry` of the server). */
export type ProviderEntry = {
  readonly id: string;
  readonly name: { readonly es: string; readonly en: string };
  readonly auth: { readonly kind: 'none' } | { readonly kind: 'apiKey' | 'bearer'; readonly optional: boolean };
  readonly capabilities: readonly string[];
};

export type ProvidersResponse = { readonly providers: readonly ProviderEntry[] };

export type ProviderOption = {
  readonly id: string;
  readonly label: string;
  /** `examples`: a mock provider of the SDK; `providers`: any other provider. */
  readonly group: 'providers' | 'examples';
  /** Why the user cannot select it now; `null` when the user can. */
  readonly disabledReason: string | null;
  /** The variant of an example provider (`full`, `minimal`, `error`, `slow`); absent on any other provider. */
  readonly variant?: string;
};

/**
 * The mock providers of a capability, as the SDK names them (ADR-0018, row "Ids of the mock
 * providers"): the variant is in the id. The ids are persisted in the bindings, so they do not change.
 */
const mockVariants = [
  { suffix: '', name: 'full' },
  { suffix: ':minimal', name: 'minimal' },
  { suffix: ':error', name: 'error' },
  { suffix: ':slow', name: 'slow' },
] as const;

const isMock = (id: string): boolean => id.startsWith('mock:');

/**
 * The reason why a provider cannot be selected: a credential that it requires. The connections
 * (the place of the credential) wait for ADR-0006, so no slot can use it yet (AGENTS.md rule 14).
 * A provider whose credential is optional also works without one: it stays enabled.
 */
export const authReason = (auth: ProviderEntry['auth']): string | null => {
  if (auth.kind === 'none' || auth.optional) return null;
  const credential = auth.kind === 'apiKey' ? 'an API key' : 'a sign-in token';
  return `Needs ${credential}. Connections are not available yet (ADR-0006 is pending).`;
};

/**
 * The choices for a slot of the capability `capabilityId`, whose binding now has `currentId`:
 *
 * - the installed providers whose manifest provides the capability, in the order of the server,
 *   each one disabled with the reason when it requires a credential;
 * - the four mock providers of the capability, always, also while the list loads or when it
 *   could not load (the editor makes their ids; the name comes from the server when it has them);
 * - the current provider when it is not one of these (a provider that the server does not have
 *   now, or that does not provide this capability), so the selector shows the real binding.
 *
 * `providers` is `null` while the list loads or when it could not load.
 */
export const providerOptionsFor = (capabilityId: string, providers: readonly ProviderEntry[] | null, currentId: string): ProviderOption[] => {
  const matching = (providers ?? []).filter((provider) => provider.capabilities.includes(capabilityId));
  const real: ProviderOption[] = matching
    .filter((provider) => !isMock(provider.id))
    .map((provider) => ({ id: provider.id, label: provider.name.en, group: 'providers', disabledReason: authReason(provider.auth) }));
  const examples: ProviderOption[] = mockVariants.map(({ suffix, name }) => {
    const id = `mock:${capabilityId}${suffix}`;
    const entry = matching.find((provider) => provider.id === id);
    return { id, label: entry?.name.en ?? `Example ${capabilityId} (${name})`, group: 'examples', disabledReason: null, variant: name };
  });
  const options = [...real, ...examples];
  if (options.some((option) => option.id === currentId)) return options;
  const unknown: ProviderOption = {
    id: currentId,
    label: currentId,
    group: 'providers',
    // While the list loads, the editor does not know yet: the option stays as it is.
    disabledReason: providers === null ? null : 'Not available: the server has no such provider for this data.',
  };
  return [unknown, ...options];
};
