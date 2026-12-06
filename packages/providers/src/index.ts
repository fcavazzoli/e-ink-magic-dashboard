import type { AnyProvider } from '@magicdashboard/sdk/provider';

// The provider registry (ADR-0011): one import and one entry for each provider of `src/<id>/`, in
// alphabetical order of the id. There is no provider yet (the system provider of card 1.26 is part
// of the server, and the first plugin is card 2.8). The plugin check of card 1.35 compares it with
// `plugins.snapshot.json` [PROPOSED, ADR-0018].

/** All the providers, in alphabetical order of the id. */
export const providers: readonly AnyProvider[] = [];
