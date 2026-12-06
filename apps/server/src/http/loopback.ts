import type { HttpClient } from '@magicdashboard/sdk/provider';
import { makeHttpClient, type HttpClientOptions } from './client.js';

/**
 * TEST ONLY (card 1.17) [PROPOSED, ADR-0018]. The client of `createHttpClient`, but it also
 * permits loopback addresses (`127.0.0.0/8`, `::1`), `http:` URLs and any port, so that a test
 * can use a local fake server (also the test of `pnpm record`, card 1.36; the CLI itself uses
 * `createHttpClient`). All the other checks stay: a private address such as `10.0.0.1` still fails.
 *
 * The server entry point does not export it, the configuration cannot turn it on, and the lint
 * forbids an import of this file from server code that is not a test.
 */
export const createLoopbackHttpClient = (options: HttpClientOptions): HttpClient => makeHttpClient(options, { loopback: true });
