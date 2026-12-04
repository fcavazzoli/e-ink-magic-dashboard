# ADR-0014 — Google OAuth for Gmail on a LAN device

- **Status:** Pending
- **Date:** 2026-12-04
- **Related:** RFP §7.2, §13; INV-003; [ADR-0011](0011-widgets-and-providers-as-plugins.md); [review](../review-2026-12-04.md) F6

## Context

The normal OAuth flow redirects to the device after the login. Google sets these restrictions:

- Web clients accept only **HTTPS** redirect URIs with a public TLD domain. They do not accept IPs or `*.local`.
- The redirect to `localhost` (loopback) does not work as it is: the browser is on a different machine, not on the Pi.
- The Gmail read scopes are **restricted**. An app in "Testing" mode issues refresh tokens that **expire after 7 days**, and to publish the app, a Google verification is necessary.
- The device flow (TV / limited input) does not allow any Gmail scope: the list of allowed scopes in the [Google documentation](https://developers.google.com/identity/protocols/oauth2/limited-input-device) includes none. Also, `gmail.readonly` and `gmail.metadata` are **restricted** scopes.
- Google no longer supports the out-of-band (OOB) "copy and paste" flow.

GitHub does not have this problem: it gives a device flow and personal access tokens with fine-grained permissions.

## Options

1. **"Desktop" client with loopback:** the editor opens the login, and Google redirects to `http://127.0.0.1:<port>` on the user's machine (which fails). The user pastes that URL into the editor, and the editor sends it to the Pi, which exchanges the code. Google does not document a pasted loopback URL as a supported use: it is fragile and can stop working.
2. **Public HTTPS relay** that receives the redirect and forwards it to the device. It is necessary to operate a service.
3. **The user's own Google Cloud project** with its own OAuth client, documented step by step.
4. **Use IMAP with an app password** (not OAuth). The RFP asks us not to use service passwords.

## Restrictions while this ADR is pending

- Do not implement the Gmail widget and its provider.
- Build the SDK `oauth2` strategy for GitHub first (Phase 4).

## Questions for tano

- Which option? Is it acceptable to renew the token every 7 days while the app is not verified?
