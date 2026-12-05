import { lookup } from 'node:dns/promises';

export type ResolvedAddress = { readonly address: string; readonly family: 4 | 6 };

/**
 * The DNS port of the provider `http` (card 1.17). The client checks each address that it
 * returns and connects only to one of them. Tests inject a fake resolver.
 */
export type Resolver = (hostname: string) => Promise<readonly ResolvedAddress[]>;

/** The resolver of the system (`getaddrinfo`, as Node uses it). Only the composition root makes it. */
export const createSystemResolver = (): Resolver => async (hostname) => {
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  return addresses.map(({ address, family }) => ({ address, family: family === 6 ? 6 : 4 }));
};
