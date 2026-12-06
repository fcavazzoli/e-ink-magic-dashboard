/**
 * Port: can the device get to the network now? When the answer changes, the real version
 * (card 2.4) publishes `network.changed { online }` on the bus (architecture §6, "Network").
 * The scheduler reads it at start-up and after each `network.changed`.
 *
 * Contract: each change of the answer of `isOnline()` is followed by `network.changed` with the
 * new value (no change without its event, also with a debounce). The scheduler drops a timer
 * that ends while the answer is "offline", and sets the timers again only at that event.
 */
export interface NetworkStatus {
  isOnline(): boolean;
}

/**
 * The development `NetworkStatus` (card 1.21): it always says "online" and never publishes
 * `network.changed`. The real network monitor for the Pi is card 2.4.
 */
export const createDevelopmentNetworkStatus = (): NetworkStatus => ({ isOnline: () => true });
