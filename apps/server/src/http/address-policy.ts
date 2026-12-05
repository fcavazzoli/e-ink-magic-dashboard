import { BlockList, isIP } from 'node:net';

// The IP addresses that the provider `http` never connects to (architecture §7, card 1.17)
// [PROPOSED, ADR-0018]. The lookup of each connection checks every resolved address against
// this list before the socket opens.

type Range = readonly [network: string, prefix: number, type: 'ipv4' | 'ipv6'];

/** Loopback: the only ranges that the test-only loopback client permits. */
const loopbackRanges: readonly Range[] = [
  ['127.0.0.0', 8, 'ipv4'],
  ['::1', 128, 'ipv6'],
];

const blockedRanges: readonly Range[] = [
  // IPv4
  ['0.0.0.0', 8, 'ipv4'], // "this network": 0.0.0.0 connects to the local host
  ['10.0.0.0', 8, 'ipv4'], // private
  ['100.64.0.0', 10, 'ipv4'], // shared address space (carrier-grade NAT)
  ['169.254.0.0', 16, 'ipv4'], // link-local (also cloud metadata 169.254.169.254)
  ['172.16.0.0', 12, 'ipv4'], // private
  ['192.0.0.0', 24, 'ipv4'], // IETF protocol assignments
  ['192.0.2.0', 24, 'ipv4'], // documentation
  ['192.88.99.0', 24, 'ipv4'], // 6to4 relay anycast
  ['192.168.0.0', 16, 'ipv4'], // private
  ['198.18.0.0', 15, 'ipv4'], // benchmarking
  ['198.51.100.0', 24, 'ipv4'], // documentation
  ['203.0.113.0', 24, 'ipv4'], // documentation
  ['224.0.0.0', 4, 'ipv4'], // multicast
  ['240.0.0.0', 4, 'ipv4'], // reserved and broadcast
  // IPv6
  ['::', 128, 'ipv6'], // unspecified
  // NAT64 `64:ff9b::/96` is not here: its embedded IPv4 address is checked (see `nat64`).
  ['64:ff9b:1::', 48, 'ipv6'], // local NAT64
  ['100::', 64, 'ipv6'], // discard
  ['2001::', 23, 'ipv6'], // IETF protocol assignments (also Teredo 2001::/32, benchmarking 2001:2::/48)
  ['2001:db8::', 32, 'ipv6'], // documentation
  ['2002::', 16, 'ipv6'], // 6to4: it embeds an IPv4 address
  ['3fff::', 20, 'ipv6'], // documentation (RFC 9637)
  ['fc00::', 7, 'ipv6'], // unique local
  ['fe80::', 10, 'ipv6'], // link-local
  ['fec0::', 10, 'ipv6'], // site-local (deprecated)
  ['ff00::', 8, 'ipv6'], // multicast
];

// Checked only for an IPv6 address: `BlockList.check` of an IPv4 address also matches an
// IPv4-mapped IPv6 rule, so these rules in the main list would block every IPv4 address.
const ipv6OnlyRanges: readonly Range[] = [
  ['::', 96, 'ipv6'], // IPv4-compatible (deprecated)
  ['::ffff:0:0', 96, 'ipv6'], // IPv4-mapped: the resolver gives IPv4 as IPv4
];

const blockListOf = (ranges: readonly Range[]): BlockList => {
  const list = new BlockList();
  for (const [network, prefix, type] of ranges) list.addSubnet(network, prefix, type);
  return list;
};

// The well-known NAT64 prefix (RFC 6052). On an IPv6-only network with DNS64, each public host
// that has only IPv4 resolves into it: the policy checks the IPv4 address of its last 32 bits.
const nat64 = blockListOf([['64:ff9b::', 96, 'ipv6']]);

/** The 16-bit groups of an IPv6 address (`isIP(address) === 6`), also with an embedded dotted IPv4 address. */
const groupsOf = (address: string): number[] => {
  let text = address.split('%', 1)[0] ?? '';
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', tail] = text.split('::');
  const parse = (part: string) => (part === '' ? [] : part.split(':').map((group) => Number.parseInt(group, 16)));
  const left = parse(head);
  const right = tail === undefined ? [] : parse(tail);
  return [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right];
};

/** The IPv4 address in the last 32 bits of an IPv6 address. */
const embeddedIpv4 = (address: string): string => {
  const groups = groupsOf(address);
  const high = groups[6] ?? 0;
  const low = groups[7] ?? 0;
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
};

export type AddressPolicy = {
  /** True when the connection must not go to `address`. A value that is not an IP address is blocked. */
  isBlocked(address: string): boolean;
};

/**
 * The address policy of the provider `http`. `allowLoopback` exists only for the test-only
 * client (`loopback.ts`): the public factory always passes `false`.
 */
export const createAddressPolicy = (options: { allowLoopback: boolean }): AddressPolicy => {
  const list = blockListOf(options.allowLoopback ? blockedRanges : [...blockedRanges, ...loopbackRanges]);
  const ipv6Only = blockListOf(ipv6OnlyRanges);
  // `::1` is also in the IPv4-compatible range `::/96`.
  const ipv6Loopback = blockListOf([['::1', 128, 'ipv6']]);
  const isBlocked = (address: string): boolean => {
    const version = isIP(address);
    if (version === 0) return true;
    if (version === 4) return list.check(address, 'ipv4');
    // NAT64: the address is blocked when its IPv4 address is blocked (also loopback).
    if (nat64.check(address, 'ipv6')) return isBlocked(embeddedIpv4(address));
    if (list.check(address, 'ipv6')) return true;
    if (options.allowLoopback && ipv6Loopback.check(address, 'ipv6')) return false;
    return ipv6Only.check(address, 'ipv6');
  };
  return { isBlocked };
};
