// @magicdashboard/sdk/provider: the entry point of a provider runtime (ADR-0011). Server only.
// It defines the `http` that a provider receives; card 1.17 implements it with the allowlist.
export { z } from 'zod';
export { defineProvider, fetcher } from './define.js';
export type { AnyProvider, FetchContext, FetchHandler, Provider, ProviderDefinition } from './define.js';
export { codeForStatus, ProviderError, slotError, toSlotError } from './errors.js';
export type { ProviderErrorOptions } from './errors.js';
export type { AbortSignalLike, Http, HttpClient, HttpRequest, HttpResponse, MapError } from './http.js';
export { mockProvider, mockProviders, SLOW_MOCK_DELAY_MS } from './mocks.js';
export { PROVIDER_TIMEOUT_MS, runProvider } from './run.js';
export type { ProviderResult, RunProviderOptions } from './run.js';
export { systemTimers } from './timers.js';
export type { Timers } from './timers.js';
