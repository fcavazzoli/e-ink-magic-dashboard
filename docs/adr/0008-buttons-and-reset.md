# ADR-0008 — Button panel, GPIO and reset semantics

- **Status:** Pending only for the reset semantics (and the button panel model and pins, when there are buttons). Accepted (tano, 2026-12-04): the buttons are optional hardware; the buttons emit commands; GPIO with `gpiomon` (libgpiod v2 CLI), with no native binding. Proposed: debounce 50 ms, long press 3 s, recovery file on the boot partition
- **Date:** 2026-12-04
- **Related:** RFP §11, §15.3, §18.5, §18.12; INV-009, INV-017, INV-018; [ADR-0005](0005-refresh-coordinator.md), [ADR-0007](0007-onboarding-wifi.md), [ADR-0010](0010-os-platform-and-node.md); [pinout](../hardware/pinout.md); [review](../review-2026-12-04.md) F2, F8

## Context

We want four buttons, but **today there is no button panel** (tano, 2026-12-04). The model, the wiring, the pins and the final assignment are not defined. A "hard reset" was requested, but it is not defined if it is a reboot, a forced power-off or a data erasure. The MVP exit criterion (RFP §15.3) asks for navigation "by buttons or GPIO mock".

## What is decided now

- **The buttons are optional hardware** (tano, 2026-12-04). Nothing on the critical path depends on them:
  - With no configured buttons, the composition root connects a `ButtonInput` that does nothing and **never starts `gpiomon`**.
  - Each button action is already a command ([ADR-0005](0005-refresh-coordinator.md)), so the editor and the API can also start it: `dashboard.next`, `dashboard.prev`, `display.refresh`, `device.showStatus`.
  - Each recovery or reset procedure gives its path **with buttons and without buttons** (table below).
- **Pins:** the single list of pins that the system rejects on save, and of pins with a warning, is in [`../hardware/pinout.md`](../hardware/pinout.md). The button configuration applies that list (behavior test).
- **GPIO access with `gpiomon`** (libgpiod v2 CLI; Raspberry Pi OS Trixie has libgpiod 2.2.1, [ADR-0010](0010-os-platform-and-node.md)) as a **child process with fixed arguments** (`execFile`, never a shell). The adapter reads the edge events from its output. **No native binding:** we rejected `node-libgpiod` because it supports only libgpiod 1.x. `onoff`, `rpio` and `pigpio` are abandoned or use sysfs, which does not work well on new kernels. Also, libgpiod prevents two processes from taking the same line. Card 0.9 sets the exact arguments (optional, only if there are buttons).
- **A button emits a command** ([ADR-0005](0005-refresh-coordinator.md)). The assignment `(button, press type) → Command` is **configuration**, and the user can edit it in the editor.
- **Input:** the `gpiomon` adapter produces raw edges (`press`/`release` with monotonic time). A **pure function** resolves debounce, short press/long press and simultaneous presses. You can test it with simulated events. The `ButtonInput` port that the server sees gives events that are already classified: `start(onEvent)`, `stop()`, with events `{ button, kind: 'short' | 'long' }`. The mock and this function are in **Phase 2**, outside the critical path of the MVP. The `gpiomon` adapter is in Phase 4.
- **[PROPOSED] Times:** debounce of **50 ms**; long press from **3 s**.
- **Confirmation of destructive commands from buttons:** the long press **is** the confirmation. The adapter emits the command with `confirmed: true` only if the press passed the threshold. To emit `device.reboot`, [ADR-0006](0006-authentication-and-pairing.md) is also necessary.
- "Reset" from buttons = `device.reboot` (**orderly reboot of the OS**). No forced power-off.
- Factory reset: **do not implement it** until tano approves the policy.

## Recovery with and without buttons

| Procedure | With buttons | Without buttons |
|---|---|---|
| Change dashboard, refresh, show status | B1–B4 (table below) | Editor or `POST /api/commands` |
| Orderly reboot | B4 long → `device.reboot` | Editor (when [ADR-0006](0006-authentication-and-pairing.md) exists) or `sudo reboot` over SSH |
| Recover network access (incorrect Wi-Fi configuration) | — (pending, [ADR-0007](0007-onboarding-wifi.md)) | **[PROPOSED]** file on the boot partition of the SD card, read at boot ([ADR-0007](0007-onboarding-wifi.md), option 3); if this is not sufficient, flash the SD card again |
| Factory reset | Pending (sequence not defined) | Pending; until then, flash the SD card again |

## Proposed default assignment (RFP §11)

| Button | Short | Long |
|---|---|---|
| B1 | `dashboard.prev` | — |
| B2 | `dashboard.next` | — |
| B3 | `display.refresh` | — |
| B4 | `device.showStatus` | `device.reboot` |

## Questions for tano

- Button panel model, chosen pins, and if the HAT uses a PH2.0 cable or a stacking header.
- Does "hard reset" mean an orderly reboot, or does it also delete the configuration?
- If there is a factory reset: what does it delete (dashboards, connections, Wi-Fi, master key), and with which button sequence?
