/**
 * One classified press of a physical button [PROPOSED, ADR-0018, ADR-0008]. The adapter (the
 * `gpiomon` adapter of Phase 4, with the pure debounce function of card 2.18) gives these
 * events; the composition root never sees raw edges.
 */
export type ButtonEvent = { readonly button: string; readonly kind: 'short' | 'long' };

/** The port of the buttons [PROPOSED, ADR-0018]. The buttons are optional (AGENTS.md rule 4). */
export type ButtonInput = {
  start(onEvent: (event: ButtonEvent) => void): void;
  stop(): void;
};

/**
 * The `ButtonInput` when no buttons are configured (ADR-0008): it gives no events and starts no
 * process (no `gpiomon`). Card 1.24 has no button configuration, so the server always uses it.
 */
export const createNoButtonInput = (): ButtonInput => ({
  start: () => undefined,
  stop: () => undefined,
});
