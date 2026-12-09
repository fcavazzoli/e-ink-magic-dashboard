import { exampleFor } from '@magicdashboard/capabilities';

import { mockManifest, mockVariants, type AnyCapability, type MockVariant } from '../manifest/manifest.js';
import { defineProvider, type AnyProvider, type FetchHandler } from './define.js';
import { ProviderError } from './errors.js';
import { wait, type Timers } from './timers.js';

/** The wait of the `:slow` mock: long enough to see `loading` in the editor, shorter than the timeout [PROPOSED, ADR-0018]. */
export const SLOW_MOCK_DELAY_MS = 5_000;

/** The options of the mock providers: the timers of `:slow`, and the wall time of the examples (`examples.atTime`). */
export type MockOptions = {
  timers: Timers;
  /** Default: none, the examples keep their own times. */
  now?: () => Date;
};

const handler = (capability: AnyCapability, variant: MockVariant, { timers, now }: MockOptions): FetchHandler => {
  switch (variant) {
    case 'full':
      return ({ query }) => Promise.resolve(exampleFor(capability, 'full', query, now?.()));
    case 'minimal':
      return ({ query }) => Promise.resolve(exampleFor(capability, 'minimal', query, now?.()));
    case 'error':
      return () => Promise.reject(ProviderError.fromStatus(503));
    case 'slow':
      return async ({ query, signal }) => {
        await wait(timers, SLOW_MOCK_DELAY_MS, signal);
        return exampleFor(capability, 'full', query, now?.());
      };
  }
};

/** The runtime of one mock provider (ADR-0011): it returns the capability examples for the query (`exampleFor`), without network. */
export const mockProvider = (capability: AnyCapability, variant: MockVariant, options: MockOptions): AnyProvider =>
  defineProvider(mockManifest(capability, variant), { fetch: { [capability.id]: handler(capability, variant, options) } });

/**
 * The four mock providers of each capability (`mock:<id>`, `:minimal`, `:error`, `:slow`), with
 * the manifests of `mockManifests`. The `:slow` mock waits through the injected `timers`.
 */
export const mockProviders = (capabilities: readonly AnyCapability[], options: MockOptions): AnyProvider[] =>
  capabilities.flatMap((capability) => mockVariants.map((variant) => mockProvider(capability, variant, options)));
