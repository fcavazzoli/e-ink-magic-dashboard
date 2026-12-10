import { z } from 'zod';
import { defineCapability } from './capability.js';

// The wall-clock time of the device, rounded down to a step (card 2.19 [PROPOSED]). The data
// changes only one time in each step, so the snapshot store publishes `snapshot.updated` and the
// panel refreshes at most one time in each step (the HAT (E) needs 180 s between refreshes and
// flashes for about 35 s). The system provider of the server fills it from the injected clock.
// The steps and the default step are [PROPOSED, ADR-0018]. The step of 2 min is for the windowed
// refresh of the HAT (E) (ADR-0031 [PROPOSED], added 2026-12-09: an additive change).
// A new capability: it waits for the review of the maintainer (AGENTS.md, ADR-0011).
export const timeClock = defineCapability({
  id: 'time.clock',
  query: z.object({
    stepMinutes: z
      .literal([2, 5, 15, 30, 60])
      .default(5)
      .describe('The time changes one time in each step of this number of minutes. A smaller step gives more refreshes of the panel.'),
  }),
  data: z.object({
    time: z.iso
      .datetime()
      .describe(
        'The wall-clock time, rounded down to the step, in ISO 8601 UTC. A step starts at a multiple of the step from 1970-01-01T00:00Z: in a time zone with an offset of 30 or 45 minutes, a step of 30 or 60 minutes does not start on the hour.',
      ),
  }),
  examples: {
    // A Wednesday at 23:55 UTC: the longest weekday in English and two digits in the hour.
    full: { time: '2026-12-09T23:55:00.000Z' },
    minimal: { time: '2026-01-01T00:00:00.000Z' },
    query: { stepMinutes: 5 },
  },
});
