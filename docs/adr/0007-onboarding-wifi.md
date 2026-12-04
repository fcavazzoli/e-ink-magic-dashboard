# ADR-0007 — Onboarding and Wi-Fi change

- **Status:** Pending
- **Date:** 2026-12-04
- **Related:** RFP §10, §18.3, §18.16; INV-003, INV-017

## Context

The Pi 2 has no integrated Wi-Fi. It uses a USB adapter. We do not know its model or if it supports AP mode. The RFP does not choose the main onboarding flow, or how to show the IP/hostname during the first setup.

## What is decided now

- The system never stores the Wi-Fi password in SQLite. The password goes from the request to a privileged helper with fixed commands, and the OS network manager stores it.
- The helper exposes only closed operations (`wifi.scan`, `wifi.connect(ssid, psk)`, `wifi.rollback`, `system.reboot`), with no generic shell (RFP §19.11).
- **Helper mechanism [Proposed]:** a systemd service that runs as root and listens on a Unix socket. Only a dedicated group can access the socket. The messages are JSON. The helper runs `nmcli` (NetworkManager) with `execFile` and arguments as a list, **never** with a shell. It validates the SSID (1–32 bytes) and the PSK (8–63 printable characters or 64 hex). It rejects values that start with `-`. The helper never logs the PSK.
- Wi-Fi change with rollback (Memento, pattern review C11): before the change, the helper stores an opaque snapshot of the active network profile. It tests the new profile with a timeout. If there is no connectivity or the LAN is lost, it restores the snapshot. The server does not interpret the snapshot. It only stores it and returns it to the helper.
- The Wi-Fi change is a command (`network.wifi.set`). It goes through the command dispatcher, the system audits it, and it needs confirmation (INV-017, [ADR-0008](0008-buttons-and-reset.md)).

## Onboarding options to evaluate in Phase 0

1. Ethernet at first + mDNS (`*.local`) or the IP shown on the screen.
2. AP mode / captive portal, if the USB adapter supports it.
3. Configuration file on the boot partition of the SD card.

## Questions for tano

- Model of the USB Wi-Fi adapter.
- Will the Pi have Ethernet available at the first boot?
- How do we show the IP/hostname in the first setup (text on the LCD/e-paper, QR)?
