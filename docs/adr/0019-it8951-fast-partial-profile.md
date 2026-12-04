# ADR-0019 — Second e-paper profile with fast partial refresh (IT8951)

- **Status:** Proposed. Pending: tano buys the hardware and selects the size (7.8" or 10.3")
- **Date:** 2026-12-04
- **Related:** INV-007, INV-008; AGENTS.md rules 5, 6 and 12; [ADR-0005](0005-refresh-coordinator.md), [ADR-0012](0012-display-profile.md), [ADR-0017](0017-prepare-partial-refresh.md); [research note](../research/fast-refresh-2026-12-04.md)

## Context

tano wants a display that is as near to a paper tablet as possible, with partial refresh (2026-12-04). The [research note](../research/fast-refresh-2026-12-04.md) shows:

- The HAT (E) (Spectra 6) has no documented fast or partial update. A full refresh takes 12.5–20 s (measured). The window command 0x83 makes the area smaller, but no source shows a shorter time.
- Paper tablets drive a raw panel through a timing controller with fast waveform modes: A2 (20–120 ms), DU (120–260 ms), GL16 and GC16 (about 450 ms).
- The IT8951 controller has these modes, and Waveshare sells it as a Pi HAT (7.8" and 10.3", 1872×1404, 16 grays). On a Pi 3, the upload of a full 4bpp image took about 0.9 s (measured). The SPI link is the limit, so a fast update must send only the changed rectangle.
- No fast color panel of 7–10" is sold to hobbyists.

ADR-0017 prepared the contracts for a partial refresh and postponed the rest until a second consumer exists. This profile is that consumer.

## Decision

1. **A new profile, `it8951`, for a Waveshare IT8951 HAT.** The HAT (E) stays as the color profile. The composition root selects one profile from the device settings. One profile makes the full combination, as rule 6 says. This adds a display; it does not replace one.
2. **The refresh limits are a property of each profile.** INV-007 does not change: each refresh goes through the coordinator. The "180 s minimum" in AGENTS.md rule 5 becomes the `refreshPolicy.minIntervalMs` of the HAT (E). Values for `it8951` **[PROPOSED]**, to be measured in Phase 0:
   - `minIntervalMs: 10_000` between full refreshes;
   - `minPartialIntervalMs: 1_000` between partial refreshes;
   - `maxPartialsBeforeFull: 10` (Inkplate's default; KOReader uses 6);
   - `maintenanceEveryMs: 24 * 3_600_000`.
3. **The frame is an `IndexedFrame` with 16 grays.** `toPalette` quantizes to 16 gray levels and dithers. `encode` packs 4 bits per pixel. The theme maps the color tokens to grays ([ADR-0016](0016-fonts-and-themes.md) gets an `it8951` theme).
4. **The partial request names a waveform.** These changes are additive to the types of [ADR-0017](0017-prepare-partial-refresh.md):

   ```ts
   export type Waveform = 'a2' | 'du' | 'gl16' | 'gc16';
   export type PresentRequest =
     | { mode: 'full'; bytes: Uint8Array }                                          // GC16 on it8951
     | { mode: 'partial'; region: Rect; waveform: Waveform; bytes: Uint8Array };   // bytes of the region only
   export type DisplayCapabilities =
     | { partial: false }
     | { partial: { alignX: number; alignW: number; maxWindows: 1; waveforms: readonly Waveform[] } };
   ```

5. **The pure function `transition()` selects the mode.** It uses `diffBounds(prev, next)` on the final frame, as ADR-0017 says. `maxWindows: 1`, so the bounding box is the only window and no rectangle merge is necessary. It sends a **full** refresh when one of these conditions is true:
   - the profile has `partial: false`;
   - the last frame is not valid, or the request is manual or maintenance;
   - the partial counter reached `maxPartialsBeforeFull`;
   - the region is larger than 50 % of the screen **[PROPOSED]**.

   If not, it sends a **partial** refresh. The region is aligned to `alignX` and `alignW`. The waveform is `du` if all pixels of the region in the old and new frames are black or white, and `gl16` if not. `a2` stays available, but the coordinator does not use it now (a dashboard has no animation).
6. **The adapter** sends commands over SPI (the same `spi-device` check as Phase 0 card 0.8), at most 24 MHz. It reads VCOM from the device settings, because each panel has its own value. It uploads only the region.
7. **INV-008 does not change.** Each refresh ends with sleep. We measure the cost of the wake-up in Phase 0. If that cost makes the partial refresh slow, a new ADR can relax INV-008 for this profile only.

## Consequences

- When this ADR is accepted, AGENTS.md rule 5 changes to: "the profile's `refreshPolicy` gives the minimum interval; the HAT (E) keeps 180 s".
- Phase 0 gets a new optional card: measure upload time and update time for each waveform on the Pi 2, the region alignment, and the cost to wake from sleep. Implementation cards go into the plan after Phase 3, when the hardware exists.
- Contracts change only additively: `Waveform`, `waveforms` in `DisplayCapabilities`, and `waveform` in the partial request. Widgets, providers and the renderer do not change.
- `transition()` gets a partial counter and the mode rules. Each rule gets a test with a fake clock, as ADR-0005 requires.
- The device shows grays, not colors. Widgets already use theme tokens, so they need no change.

## Open questions

- Which size: 7.8" or 10.3"? And what is the price?
- What alignment does the IT8951 need for a region at 4bpp and at 1bpp?
- How long do A2, DU, GL16 and GC16 take on this HAT when a Pi 2 drives it?
- Do we use an existing Node package (`it8951`, `node-it8951`) or our own adapter? Neither package was tested on a Pi 2 with Node 22.
- Does the Pi 2 SPI reach 24 MHz with this HAT?
