// The fake clock is a test double: tests import it from ./clock/fake-clock.js, not from here.
export { createSystemClock } from './clock/index.js';
export type { SystemClockOptions, TimeSync } from './clock/index.js';
