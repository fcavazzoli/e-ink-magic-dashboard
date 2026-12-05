import type { HttpClient } from '@magicdashboard/sdk/provider';
import { makeHttpClient, type HttpClientOptions } from './client.js';

/**
 * The `HttpClient` of one provider (card 1.17) [PROPOSED, ADR-0018]: the composition root makes
 * one for each provider and gives it to `runProvider`. Before the provider gets a response:
 *
 * - only an `https:` URL on the default port, with no user name or password, to a host of
 *   `manifest.hosts`;
 * - each resolved address is checked (no private, loopback, link-local, unique-local or
 *   IPv4-mapped address) and the socket connects to that address (no second DNS lookup);
 *   SNI and `Host` stay the host name;
 * - up to `HTTP_MAX_REDIRECTS` redirects, each to the same host;
 * - a body of up to `HTTP_MAX_RESPONSE_BYTES`, counted as it arrives;
 * - a total deadline of `HTTP_TIMEOUT_MS`;
 * - the credential goes where `manifest.auth` says; it is never in an error or a log line.
 *
 * There is no option that permits loopback addresses: that client is only in `loopback.ts`.
 */
export const createHttpClient = (options: HttpClientOptions): HttpClient => makeHttpClient(options, { loopback: false });
