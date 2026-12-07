# ADR-0020 — The e-paper HAT (E) is the MVP display

- **Status:** Accepted (tano, 2026-12-06): the Waveshare 7.3" e-Paper HAT (E) on the Raspberry Pi 2 is the MVP display, and the HDMI LCD MVP is dropped. Proposed: the order of the MVP path and the other plan changes that the implementer chose (section "Consequences for the plan")
- **Date:** 2026-12-06
- **Related:** RFP §1, §2.1, §2.3, §9.4, §12.3, §15.2, §15.3, §16, §17, §18.2; INV-004, INV-008, INV-015; [ADR-0009](0009-e6-format-hat-e.md), [ADR-0010](0010-os-platform-and-node.md), [ADR-0012](0012-display-profile.md), [ADR-0016](0016-fonts-and-themes.md), [ADR-0018](0018-phase-1-implementation-defaults.md) (row "HAT (E) parts of card 1.7"); [plan](../plan.md) cards 0.1–0.4, 2.1, 3.2, 3.3, 3.4; [pinout](../hardware/pinout.md#board-as-tested)

## Context

The RFP (§1, §2.1, §17) put an MVP with the 7" LCD first, and the e-paper display after it:

- Phase 2 of the [plan](../plan.md) was "MVP on the Pi 2 with LCD". Its card 2.1 was an LCD `DisplayProfile` through `/dev/fb0`, and its exit was "except the Waveshare adapter".
- Phase 3 was "Real e-paper": the SPI/GPIO adapter (3.2) and the hardware checklist (3.3), after the MVP.
- Card 0.3 identified the 7" LCD and the Wi-Fi adapter. On 2026-12-04 the Pi had no LCD that we could identify: `fb0` was an HDMI screen at 1920×1080 ([pinout](../hardware/pinout.md#hardware-to-record-in-phase-0)).

On 2026-12-06 the situation is different:

- The Waveshare 7.3" HAT (E) (Spectra 6) is connected to the Pi 2 of tano.
- The official Waveshare driver (`waveshareteam/e-Paper`, cloned on the Pi at `~/e-Paper`) operates the panel. The own clock script of tano runs it every 3 min, with at least 180 s between refreshes.
- tano measured the refresh time on 2026-12-03 ([ADR-0009](0009-e6-format-hat-e.md#measured-on-the-panel)).
- The pure HAT (E) parts are on master: the profile `hatE`, the palette, the dithering, `packNibbles`, the `hat-e` preview (card 1.7, ADR-0018 row "HAT (E) parts of card 1.7"), and `packNibbles` validated against the bytes of the official driver (cards 0.6 and 3.1).

The owner wrote in the chat (tano, 2026-12-06): "btw, I dont want the HDMI LCD MVP. I alredy have the e-ink display conected. Lets focus on that".

## Decision

### Accepted (tano, 2026-12-06)

- The **MVP display** is the **Waveshare 7.3" e-Paper HAT (E)** (Spectra 6, 800×480, SPI) on the **Raspberry Pi 2**.
- The **HDMI/7" LCD MVP is dropped**. The MVP has no LCD `DisplayProfile`, no `/dev/fb0` adapter and no LCD theme.

### Consequences for the plan

The rows of card 2.1, of card 0.3 and of the RFP §15.3 line about the LCD are direct results of the accepted decision: no LCD in the MVP. The other rows are **[PROPOSED]**: the implementer chose them (the order of the MVP path, cards 3.2 and 3.3 in the MVP exit, the Phase 2 cards that stay, the text that replaces the other RFP lines, and the Node range of the checklist). They are reversible: tano can change each one.

| Topic | Change |
|---|---|
| Card 2.1 (LCD `DisplayProfile` through `/dev/fb0`) | Dropped. The row stays in the plan, marked as dropped |
| Card 0.3 (identify the 7" LCD and the Wi-Fi adapter) | The LCD part is dropped. The Wi-Fi part is done (2026-12-04, [pinout](../hardware/pinout.md#hardware-to-record-in-phase-0)) |
| Cards 3.2 and 3.3 | They move into the MVP path. They keep their numbers. Card 3.3 also verifies scenario 2 on the panel, and is blocked by 3.4 |
| Card 3.4 (new) | The server with profile `hat-e`: the config accepts `hat-e`, the composition root builds `hatE` with the adapter of 3.2, and the active dashboard shows on the panel. Blocked by 1.24 and 3.2. Before this card, no card put the HAT (E) into the running server |
| Order of the MVP path after Phase 1 | 0.2 (power supply) → 0.4 + 0.7 → 0.8 (Node SPI spike on the Pi) → 3.2 (SPI/GPIO adapter) → 3.4 (the server with profile `hat-e`) → 3.3 (hardware checklist), in parallel with the other Phase 2 cards. Card 3.1 is done |
| Phase 2 cards that stay | 2.2 to 2.17 (none of them is an LCD card), and 2.18 (optional, as before) |
| MVP exit (plan, Phase 2 "Done when") | It includes the Waveshare adapter (3.2), the server with profile `hat-e` (3.4) and the checks of 3.3. It does not say "except the Waveshare adapter" any more |
| RFP §15.3 "The available LCD shows the frame" | Replaced by: the HAT (E) shows the frame, with ≥180 s between refreshes and sleep after each refresh |
| RFP §15.3 "Waveshare adapter integrated after the official demo is validated" | It is part of the MVP exit (card 3.2) |
| RFP §15.2 scenario 2 ("it shows on the LCD") | It shows on the HAT (E). Cards 3.4 and 3.3 verify it on the panel |
| RFP §15.2 scenario 10 ("the mock, the LCD and the HAT") | The file profile (mock) and the HAT (E). Card 3.3 verifies it on the panel |
| RFP §9.4 (development LCD mode) | No LCD mode. The development simulation of the panel is the file profile with the 180 s policy (`simulateHatE`, ADR-0018 row "Configuration fields") |
| RFP §12.3 row "Raspberry Pi 2 + LCD 7”" | Not a target of the MVP. The row "Raspberry Pi 2 + Waveshare E" is the MVP target |
| [Hardware checklist](../hardware/checklist.md) items 2 and 3: `node --version` gives `v22.22.3` | Any Node 22 from 22.18.0 (the range of `engines.node`, `>=22.18.0 <23`). The Pi runs the official Node 22.23.5 (`linux-armv7l`, [pinout](../hardware/pinout.md#board-as-tested)); `.nvmrc` and the armv7 image pin 22.23.5 since 2026-12-07 (before: 22.22.3) |

## Consequences

- The plan ([`docs/plan.md`](../plan.md)) marks card 2.1 and the LCD part of card 0.3 as dropped, with a dated note. Phase 2 is now "MVP on the Pi 2 with the e-paper HAT (E)". Phase 3 says that its cards 3.2 and 3.3 are in the MVP path. No other card was blocked by 2.1 or by the LCD.
- The text of the RFP does not change (it is a literal copy). The RFP has a dated note that links this ADR and names the sections that mention the LCD MVP.
- The invariants INV-001..INV-020 do not change. INV-004 (hardware independence) still applies: the domain does not know the HAT (E). Only `packages/display` and the `ButtonInput` adapter know about GPIO and SPI (AGENTS.md rule 4).
- The `DisplayProfile` design ([ADR-0012](0012-display-profile.md)) does not change: a different display is a new profile. An LCD profile stays possible after the MVP, but no card builds it now. ADR-0012 and [ADR-0016](0016-fonts-and-themes.md) have dated notes: their LCD parts are not part of the MVP. Their text does not change.
- These ADRs mention the LCD only as one possible output, and their text does not change: [ADR-0002](0002-package-structure.md) (Superseded), [ADR-0005](0005-refresh-coordinator.md) (cooldown 0 on file/LCD), [ADR-0006](0006-authentication-and-pairing.md) and [ADR-0007](0007-onboarding-wifi.md) (a code or an address on the "LCD/e-paper"), [ADR-0009](0009-e6-format-hat-e.md) (the development simulator).
- The pending decision "Model, connection and resolution of the 7" LCD" (RFP §18.2) is not necessary for the MVP ([ADR index](README.md#pending-decisions-without-an-adr-yet)).
- The code does not change. The server `profile` stays `file` until card 3.4 puts the HAT (E) adapter of card 3.2 into the server (ADR-0018 rows "HAT (E) parts of card 1.7" and "Configuration fields").

### What does not change status

- [ADR-0009](0009-e6-format-hat-e.md) stays **Proposed**. The format (cards 0.6 and 3.1) and the refresh time (2026-12-03) are validated on the real panel. The colors (card 0.5) and `spi-device` (card 0.8) are not validated yet.
- [ADR-0010](0010-os-platform-and-node.md) stays **Partly accepted**: the exit before the EOL of Node 22 is still pending.
- [ADR-0006](0006-authentication-and-pairing.md) stays **Pending**, and the weather vendor ADR (RFP §18.9) is not open yet. The MVP exit is still blocked by these two decisions, as before.
- [ADR-0008](0008-buttons-and-reset.md): the buttons stay optional.

## Open questions

- **Power supply (card 0.2).** The Pi reported under-voltage during the runs of the driver. Card 0.2 must measure a correct supply before card 0.8 and the measurements of card 0.5.
- **Refresh mode of card 3.2.** Driver default or "FAST" (ADR-0018, row "HAT (E) refresh mode for card 3.2", Proposed).
- **LCD after the MVP.** Does tano want an LCD profile later? No card for it now.
- **Simulated refresh time in development.** RFP §9.4 asks for a simulated refresh time. `simulateHatE` applies only the 180 s policy: the file adapter presents at once. No card adds a simulated refresh duration now (ADR-0009 item 6, ADR-0012 note).
