import { Socket } from 'node:net';

import type { BrowserContext } from '@playwright/test';

// The proof that the E2E test of card 1.38 is offline [PROPOSED, ADR-0018, row "Offline E2E"].
// Three guards, and the test expects each list of blocked attempts to be empty at the end:
//   1. `guardSockets`: no TCP connection from the Playwright process (where the fake clock server
//      runs) to an address that is not loopback. It stops the connection before a DNS lookup.
//   2. `offlineResolver`: the DNS port of the provider `http` of the server (card 1.17) answers
//      no lookup.
//   3. `guardBrowser`: the browser sends no request to an origin that is not the server.
// The test also shows that guards 1 and 3 stop a real attempt, so an empty list is a proof.

const loopbackHosts = new Set(['localhost', '::1', '[::1]', '0:0:0:0:0:0:0:1']);
const isLoopback = (host: string): boolean => loopbackHosts.has(host) || /^127\.\d+\.\d+\.\d+$/.test(host) || /^::ffff:127\.\d+\.\d+\.\d+$/.test(host);

export type SocketGuard = {
  /** `<host>:<port>` of each connection that the guard stopped. */
  readonly blocked: string[];
  /** Puts back the real `Socket.prototype.connect`. */
  restore(): void;
};

/**
 * Wraps `Socket.prototype.connect`, which each TCP client of Node uses (`net.connect`, `http`,
 * `https`, `fetch`). A connection to a host that is not loopback is recorded and destroyed with
 * an error before the socket looks up or connects. A Unix socket or a pipe (no host) is local.
 */
export function guardSockets(): SocketGuard {
  const blocked: string[] = [];
  const original = Socket.prototype.connect;
  const guarded = function (this: Socket, ...args: unknown[]): Socket {
    // `net.connect` gives one array of normalized arguments; a direct call gives (options) or (port, host).
    const first = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0];
    let host: string | undefined;
    let port: unknown;
    let path: unknown;
    if (typeof first === 'object' && first !== null) {
      ({ host, port, path } = first as { host?: string; port?: unknown; path?: unknown });
    } else {
      port = first;
      host = typeof args[1] === 'string' ? args[1] : undefined;
    }
    if (typeof path === 'string' || isLoopback(host ?? 'localhost')) return (original as (...a: unknown[]) => Socket).apply(this, args);
    blocked.push(`${host}:${String(port)}`);
    process.nextTick(() => this.destroy(new Error(`offline E2E: the connection to ${host}:${String(port)} is blocked`)));
    return this;
  };
  Socket.prototype.connect = guarded as typeof Socket.prototype.connect;
  return {
    blocked,
    restore: () => {
      Socket.prototype.connect = original;
    },
  };
}

/** The `Resolver` of the server (card 1.17) for the offline test: it records the host name and answers no lookup. */
export function offlineResolver(): { readonly lookups: string[]; resolve(hostname: string): Promise<never> } {
  const lookups: string[] = [];
  return {
    lookups,
    resolve: (hostname) => {
      lookups.push(hostname);
      return Promise.reject(new Error(`offline E2E: no DNS lookup of ${hostname}`));
    },
  };
}

/**
 * Aborts each request of the browser context to an origin that is not `origin` (the server) and
 * records its URL. `data:` and `blob:` URLs do not go to the network. `route` does not see
 * WebSockets, so `routeWebSocket` also records and closes each WebSocket to a different origin
 * (a WebSocket to the server connects).
 */
export async function guardBrowser(context: BrowserContext, origin: string): Promise<string[]> {
  const blocked: string[] = [];
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith(`${origin}/`) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    blocked.push(url);
    return route.abort('internetdisconnected');
  });
  const socketOrigin = origin.replace(/^http/, 'ws');
  await context.routeWebSocket(/.*/, (socket) => {
    const url = socket.url();
    if (url.startsWith(`${socketOrigin}/`)) return socket.connectToServer();
    blocked.push(url);
    return socket.close();
  });
  return blocked;
}
