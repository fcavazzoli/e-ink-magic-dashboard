import { describe, expect, it } from 'vitest';
import { createAddressPolicy } from './address-policy.js';

const policy = createAddressPolicy({ allowLoopback: false });
const loopbackPolicy = createAddressPolicy({ allowLoopback: true });

describe('the address policy of the provider http', () => {
  it.each([
    ['8.8.8.8', 'public'],
    ['1.1.1.1', 'public'],
    ['93.184.216.34', 'public'],
    ['172.15.255.255', 'public'],
    ['172.32.0.1', 'public'],
    ['100.63.255.255', 'public'],
    ['2606:4700:4700::1111', 'public'],
    ['2a00:1450:4001:80b::200e', 'public'],
    ['64:ff9b::808:808', 'NAT64 of a public IPv4 address (IPv6-only network with DNS64)'],
    ['64:ff9b::93.184.216.34', 'NAT64 of a public IPv4 address in dotted form'],
  ])('permits the public address %s (%s)', (address) => {
    expect(policy.isBlocked(address)).toBe(false);
    expect(loopbackPolicy.isBlocked(address)).toBe(false);
  });

  it.each([
    ['127.0.0.1', 'loopback'],
    ['127.255.255.254', 'loopback'],
    ['::1', 'IPv6 loopback'],
    ['10.0.0.1', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.1.10', 'private'],
    ['169.254.169.254', 'link-local (cloud metadata)'],
    ['0.0.0.0', 'this network'],
    ['100.64.0.1', 'shared address space'],
    ['224.0.0.251', 'multicast'],
    ['255.255.255.255', 'broadcast'],
    ['fe80::1', 'IPv6 link-local'],
    ['fc00::1', 'unique local'],
    ['fd12:3456::1', 'unique local'],
    ['::', 'unspecified'],
    ['::ffff:10.0.0.1', 'IPv4-mapped private'],
    ['::ffff:127.0.0.1', 'IPv4-mapped loopback'],
    ['::ffff:8.8.8.8', 'IPv4-mapped (the resolver gives IPv4 as IPv4)'],
    ['::ffff:a00:1', 'IPv4-mapped in hex form'],
    ['::10.0.0.1', 'IPv4-compatible'],
    ['64:ff9b::a00:1', 'NAT64 with a private IPv4 address'],
    ['64:ff9b::127.0.0.1', 'NAT64 with a loopback IPv4 address'],
    ['64:ff9b::a9fe:a9fe', 'NAT64 with the cloud metadata address'],
    ['64:ff9b:1::808:808', 'local NAT64'],
    ['2001:0:4136:e378:8000:63bf:3fff:fdd2', 'Teredo'],
    ['2001:2::1', 'IPv6 benchmarking'],
    ['2001:db8::1', 'IPv6 documentation'],
    ['3fff::1', 'IPv6 documentation (RFC 9637)'],
    ['2002:a00:1::1', '6to4 with a private IPv4 address'],
    ['ff02::1', 'IPv6 multicast'],
    ['not-an-ip', 'a value that is not an IP address'],
    ['', 'an empty value'],
  ])('blocks %s (%s)', (address) => {
    expect(policy.isBlocked(address)).toBe(true);
  });

  it('the loopback option permits only loopback addresses', () => {
    expect(loopbackPolicy.isBlocked('127.0.0.1')).toBe(false);
    expect(loopbackPolicy.isBlocked('::1')).toBe(false);
    for (const address of ['10.0.0.1', '64:ff9b::a00:1', '192.168.1.10', '169.254.169.254', 'fd12:3456::1', '::ffff:10.0.0.1', '0.0.0.0']) {
      expect(loopbackPolicy.isBlocked(address)).toBe(true);
    }
  });
});
