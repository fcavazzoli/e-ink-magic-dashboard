import { z } from 'zod';
import type { Capability } from '@magicdashboard/capabilities';
import type { ProviderId } from '@magicdashboard/types';

// The provider manifest (ADR-0011, decision 3): what a provider is, without network code.
// It runs also in the browser (through `@magicdashboard/providers/manifest`, which the editor can
// import), so this file has no runtime of the provider and never imports `sdk/provider`.

export type AnyCapability = Capability<z.ZodObject, z.ZodType>;

/**
 * How the provider authenticates. Only a declaration: the SDK `http` applies the credential
 * (card 1.17), and the provider never reads the vault (ADR-0006 is Pending).
 */
export type ProviderAuth =
  | { readonly kind: 'none' }
  | { readonly kind: 'apiKey'; readonly in: 'header' | 'query'; readonly name: string; readonly optional: boolean }
  | { readonly kind: 'bearer'; readonly optional: boolean };

/** Requests that the provider permits, for each `(provider, connection)`. The SDK applies it in Phase 2. */
export type ProviderQuota = { readonly perMinute?: number; readonly perMonth?: number };

export type ProviderManifest<Cfg extends z.ZodObject = z.ZodObject> = {
  readonly id: ProviderId;
  readonly name: { readonly es: string; readonly en: string };
  readonly auth: ProviderAuth;
  readonly configSchema: Cfg;
  /** The only hosts that the `http` of the provider can request (HTTPS). */
  readonly hosts: readonly string[];
  readonly quota: ProviderQuota;
  readonly provides: readonly AnyCapability[];
};

export type ProviderManifestInput<Cfg extends z.ZodObject> = {
  id: string;
  name: { es: string; en: string };
  auth: ProviderAuth;
  configSchema: Cfg;
  hosts: readonly string[];
  quota: ProviderQuota;
  provides: readonly AnyCapability[];
};

/** No credential. */
export const noAuth = (): ProviderAuth => ({ kind: 'none' });

const headerOrParamName = /^[A-Za-z0-9_.-]{1,64}$/;

/** An API key in a header or in a query parameter. `optional`: the provider also works without a key. */
export const apiKey = (opts: { in: 'header' | 'query'; name: string; optional?: boolean }): ProviderAuth => {
  if (!headerOrParamName.test(opts.name)) {
    throw new RangeError(`apiKey: "${opts.name}" is not a valid header or parameter name`);
  }
  return { kind: 'apiKey', in: opts.in, name: opts.name, optional: opts.optional ?? false };
};

/** A token in `Authorization: Bearer <token>`. */
export const bearer = (opts: { optional?: boolean } = {}): ProviderAuth => ({ kind: 'bearer', optional: opts.optional ?? false });

// Lowercase letters, digits and `-`, 1 to 63 characters. Not `manifest` (the entry folder of
// `providers`, ADR-0018) and no `:` (the ids of the mock providers use it).
const providerIdPattern = /^[a-z0-9][a-z0-9-]{0,62}$/;
const reservedIds = new Set(['manifest']);

// A DNS name with at least two labels, in lowercase. The last label has a letter, so an IP
// address is not a host. No scheme, port, path or wildcard.
const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const hostPattern = new RegExp(`^(?=.{1,253}$)${label}(?:\\.${label})*\\.(?=[a-z0-9-]*[a-z])${label}$`);

const isQuotaValue = (value: number | undefined): boolean => value === undefined || (Number.isInteger(value) && value > 0);

/**
 * Factory of a provider manifest (ADR-0011). It checks what the author writes and throws a
 * `RangeError` when the module loads: an id that is not valid or is reserved, a host that is
 * not a DNS name, a quota that is not a positive integer, no capability or a repeated one.
 */
export const defineProviderManifest = <Cfg extends z.ZodObject>(m: ProviderManifestInput<Cfg>): ProviderManifest<Cfg> => {
  const where = `defineProviderManifest(${m.id})`;
  if (!providerIdPattern.test(m.id) || reservedIds.has(m.id)) {
    throw new RangeError(`${where}: the id must be 1 to 63 lowercase letters, digits or "-", and not "manifest"`);
  }
  const badHost = m.hosts.find((host) => !hostPattern.test(host));
  if (badHost !== undefined) {
    throw new RangeError(`${where}: "${badHost}" is not a host name (no scheme, port, path, wildcard or IP address)`);
  }
  if (!isQuotaValue(m.quota.perMinute) || !isQuotaValue(m.quota.perMonth)) {
    throw new RangeError(`${where}: each quota value must be a positive integer`);
  }
  if (m.provides.length === 0) throw new RangeError(`${where}: the provider provides no capability`);
  const ids = m.provides.map((cap) => cap.id);
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined) throw new RangeError(`${where}: the capability ${repeated} is in provides more than one time`);
  return { ...m, id: m.id as ProviderId, hosts: [...m.hosts], provides: [...m.provides] };
};

// The automatic mock providers (ADR-0011, ADR-0018 [PROPOSED]): their manifests, without the
// runtime. Their runtime is in `sdk/provider` (`mockProviders`). The editor lists them from
// `GET /api/providers` (card 1.31).

export const mockVariants = ['full', 'minimal', 'error', 'slow'] as const;
export type MockVariant = (typeof mockVariants)[number];

/** `mock:<capabilityId>` for `full`, `mock:<capabilityId>:<variant>` for the other variants. */
export const mockProviderId = (capabilityId: string, variant: MockVariant = 'full'): ProviderId =>
  (variant === 'full' ? `mock:${capabilityId}` : `mock:${capabilityId}:${variant}`) as ProviderId;

const variantNames: Record<MockVariant, { es: string; en: string }> = {
  full: { es: 'completo', en: 'full' },
  minimal: { es: 'mínimo', en: 'minimal' },
  error: { es: 'error', en: 'error' },
  slow: { es: 'lento', en: 'slow' },
};

// A mock has no configuration.
const noConfig = z.object({});

/** The manifest of one mock provider: no auth, no host, no quota, no configuration. */
export const mockManifest = (capability: AnyCapability, variant: MockVariant): ProviderManifest<typeof noConfig> => ({
  id: mockProviderId(capability.id, variant),
  name: {
    es: `Ejemplo ${capability.id} (${variantNames[variant].es})`,
    en: `Example ${capability.id} (${variantNames[variant].en})`,
  },
  auth: noAuth(),
  configSchema: noConfig,
  hosts: [],
  quota: {},
  provides: [capability],
});

/** The manifests of the four mock providers of each capability, in the order of `mockVariants`. */
export const mockManifests = (capabilities: readonly AnyCapability[]): ProviderManifest<typeof noConfig>[] =>
  capabilities.flatMap((capability) => mockVariants.map((variant) => mockManifest(capability, variant)));
