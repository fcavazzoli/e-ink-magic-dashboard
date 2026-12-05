import { ProviderError } from '@magicdashboard/sdk/provider';
import type { SlotErrorCode } from '@magicdashboard/types';

/** Why the provider `http` stopped a request [PROPOSED, ADR-0018, card 1.17]. */
export type HttpFailure =
  /** The URL does not parse, has a user name or a password, or has a scheme or a port that is not permitted. */
  | 'url'
  /** Node rejected the request before it was sent (for example a header value with a line break). */
  | 'request'
  /** The host of the URL is not in the `hosts` of the manifest. */
  | 'host_not_allowed'
  /** The auth of the manifest is mandatory and the client has no credential. */
  | 'credential_missing'
  /** The resolver failed or gave no address. */
  | 'dns'
  /** The resolver gave an address that the policy blocks (private, loopback, link-local, ...). */
  | 'blocked_address'
  /** A redirect to a different scheme, host or port. */
  | 'redirect_host'
  /** More redirects than `HTTP_MAX_REDIRECTS`. */
  | 'redirect_limit'
  /** The response body is larger than `HTTP_MAX_RESPONSE_BYTES`. */
  | 'too_large'
  /** No complete response in `HTTP_TIMEOUT_MS`. */
  | 'timeout'
  /** The connection, the TLS handshake or the response failed. */
  | 'connection';

const codes: Record<HttpFailure, SlotErrorCode> = {
  url: 'unknown',
  request: 'unknown',
  host_not_allowed: 'unknown',
  credential_missing: 'auth',
  dns: 'network',
  blocked_address: 'network',
  redirect_host: 'upstream',
  redirect_limit: 'upstream',
  too_large: 'upstream',
  timeout: 'timeout',
  connection: 'network',
};

// Fixed texts: an error of the `http` never contains the URL, the query, the headers or the
// text of a Node error, so it never contains the credential (AGENTS.md rule 9).
const messages: Record<HttpFailure, string> = {
  url: 'The URL is not permitted.',
  request: 'The request is not valid.',
  host_not_allowed: 'The host is not in the hosts of the provider manifest.',
  credential_missing: 'The provider needs a credential and has none.',
  dns: 'The host name did not resolve.',
  blocked_address: 'The host resolved to an address that is not permitted.',
  redirect_host: 'The service redirected to a different host.',
  redirect_limit: 'The service redirected too many times.',
  too_large: 'The response is larger than the limit.',
  timeout: 'The service did not answer in time.',
  connection: 'The connection to the service failed.',
};

/**
 * A request that the provider `http` stopped. It is a `ProviderError`, so the runner gives the
 * widget a `SlotError` with its `code`. The message is fixed; `systemCode` is only the code of
 * the Node error (for example `ECONNREFUSED`), never its message.
 */
export class HttpClientError extends ProviderError {
  readonly reason: HttpFailure;
  readonly systemCode: string | undefined;

  constructor(reason: HttpFailure, systemCode?: string) {
    super(codes[reason], messages[reason]);
    this.reason = reason;
    this.systemCode = systemCode;
  }
}
