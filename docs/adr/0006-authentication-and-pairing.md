# ADR-0006 — Administration authentication, pairing and TLS on the LAN

- **Status:** Pending
- **Date:** 2026-12-04
- **Related:** RFP §6.2, §10.3, §13, §18.10, §18.11; INV-003, INV-017

## Context

The editor manages secrets and destructive operations. The RFP says that we must not assume that the LAN is trusted. But it does not define how the administrator authenticates, or how the system protects the first setup.

## Restrictions while this ADR is pending

- The server listens only on the LAN. It is never exposed to the internet. In development, it listens only on localhost.
- Defenses that do not depend on the decision: validate `Host` and `Origin` (against DNS rebinding and CSRF from other sites), only `application/json` in mutations, closed CORS, a request size limit, and a rate limit.
- SSE sends only event types and ids, never data.
- **Do not implement** these items until this ADR is accepted: the vault and connections (`POST /api/connections`), and destructive commands (`device.reboot`, `connection.delete`, `network.wifi.set`, factory reset).
- Put the mutating routes behind an auth middleware. At first it allows all requests and has a TODO that points to this ADR. Thus, auth added later does not make changes to each route necessary.

## Options to evaluate

1. Administrator password set in the first setup + `HttpOnly`, `SameSite=Strict` session cookie, CSRF token.
2. Pairing code shown on the physical display (LCD/e-paper). The user types it in the browser. Then a session as in 1.
3. TLS with a self-signed certificate generated on the device (browser warning), or HTTP on the LAN.

## Questions for tano

- Password, on-screen code, or both?
- Is HTTP on the LAN acceptable for normal use, or is self-signed HTTPS mandatory?
- How many administrators? (The RFP excludes public multi-user use.)
