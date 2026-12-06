import { describe, expect, it } from 'vitest';

import { createFakeClock } from '../clock/fake-clock.js';
import { createRateLimiter } from './rate-limit.js';
import { contentTypeAllowed, hostAllowed, originAllowed } from './request-guards.js';

const allowed = ['localhost', '127.0.0.1', '[::1]', 'magicdashboard.local'];

describe('hostAllowed', () => {
  it('accepts an allowed host name with or without a port, in any case', () => {
    for (const host of ['localhost', 'localhost:8080', '127.0.0.1:80', '[::1]:8080', '[::1]', 'MagicDashboard.local']) expect(hostAllowed(host, allowed)).toBe(true);
  });

  it('rejects other hosts, a missing Host, userinfo and malformed values', () => {
    for (const host of [undefined, '', 'evil.example', 'localhost.evil.example', 'user@localhost', 'localhost:80:80', 'localhost:abc', '[::1', 'localhost/x'])
      expect(hostAllowed(host, allowed)).toBe(false);
  });
});

describe('originAllowed', () => {
  it('accepts no Origin, and an http or https origin on an allowed host on any port (the Vite dev server)', () => {
    for (const origin of [undefined, 'http://localhost:5173', 'https://magicdashboard.local', 'http://127.0.0.1:8080']) expect(originAllowed(origin, allowed)).toBe(true);
  });

  it('rejects null, other hosts, other schemes and values that are not an origin', () => {
    for (const origin of ['null', 'https://evil.example', 'http://localhost.evil.example', 'file:///tmp/x.html', 'ws://localhost', 'http://localhost/path', 'not a url'])
      expect(originAllowed(origin, allowed)).toBe(false);
  });
});

describe('contentTypeAllowed', () => {
  it('a POST, PUT or PATCH needs application/json, also with no body', () => {
    for (const method of ['POST', 'PUT', 'PATCH']) {
      expect(contentTypeAllowed(method, 'application/json', false)).toBe(true);
      expect(contentTypeAllowed(method, 'application/json; charset=utf-8', true)).toBe(true);
      expect(contentTypeAllowed(method, undefined, false)).toBe(false);
      expect(contentTypeAllowed(method, 'text/plain', true)).toBe(false);
      expect(contentTypeAllowed(method, 'application/jsonx', true)).toBe(false);
    }
  });

  it('a DELETE needs application/json only with a body; a GET has no rule', () => {
    expect(contentTypeAllowed('DELETE', undefined, false)).toBe(true);
    expect(contentTypeAllowed('DELETE', 'text/plain', true)).toBe(false);
    expect(contentTypeAllowed('GET', 'text/plain', true)).toBe(true);
  });
});

describe('createRateLimiter', () => {
  it('permits the limit in one window for each IP, then gives the time to the next window', () => {
    const clock = createFakeClock();
    const limiter = createRateLimiter({ clock, limit: 2, windowMs: 60_000 });
    expect(limiter.take('a')).toEqual({ allowed: true });
    expect(limiter.take('a')).toEqual({ allowed: true });
    clock.advanceMonotonic(15_000);
    expect(limiter.take('a')).toEqual({ allowed: false, retryAfterMs: 45_000 });
    expect(limiter.take('b')).toEqual({ allowed: true });
    clock.advanceMonotonic(45_000);
    expect(limiter.take('a')).toEqual({ allowed: true });
  });

  it('keeps at most maxClients IP addresses: a new IP removes the oldest window', () => {
    const clock = createFakeClock();
    const limiter = createRateLimiter({ clock, limit: 1, windowMs: 60_000, maxClients: 2 });
    limiter.take('a');
    limiter.take('b');
    expect(limiter.take('a').allowed).toBe(false);
    limiter.take('c');
    // The window of `a` went out (the oldest): `a` starts a new window.
    expect(limiter.take('a').allowed).toBe(true);
  });
});
