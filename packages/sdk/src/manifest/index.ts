// @magicdashboard/sdk/manifest: the entry point of a provider `manifest.ts` (ADR-0011). No
// network code and no provider runtime: the editor imports it.
export { z } from 'zod';
export {
  apiKey,
  bearer,
  defineProviderManifest,
  mockManifest,
  mockManifests,
  mockProviderId,
  mockVariants,
  noAuth,
} from './manifest.js';
export type {
  AnyCapability,
  MockVariant,
  ProviderAuth,
  ProviderManifest,
  ProviderManifestInput,
  ProviderQuota,
} from './manifest.js';
