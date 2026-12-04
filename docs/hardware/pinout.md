# Pinout y cableado

> Fuente: [wiki oficial de Waveshare 7.3" e-Paper HAT (E)](https://www.waveshare.com/wiki/7.3inch_e-Paper_HAT_%28E%29_Manual), resumido en el [RFP §2.2](../rfp.md#22-especificaciones-oficiales-de-waveshare-hat-e).
> Confirmar orientación y tensión de la placa antes de energizar.

## Pines reservados por el HAT (E) — no usar para botones (INV-009)

| Señal | GPIO (BCM) | Pin físico |
|---|---|---|
| MOSI | 10 | 19 |
| SCLK | 11 | 23 |
| CE0 | 8 | 24 |
| DC | 25 | 22 |
| RST | 17 | 11 |
| BUSY | 24 | 18 |
| VCC | — | 3.3 V / 5 V según revisión de placa |
| GND | — | GND |

## Botones

**[PENDIENTE]** → [ADR-0008](../adr/0008-botonera-y-reset.md). Completar esta tabla cuando se elija la botonera.

| Botón | GPIO (BCM) | Pin físico | Pull-up/down |
|---|---|---|---|
| B1 | — | — | — |
| B2 | — | — | — |
| B3 | — | — | — |
| B4 | — | — | — |

## Hardware a registrar en Fase 0

| Ítem | Valor |
|---|---|
| Revisión Pi 2 (v1.1 / v1.2) | — |
| Adaptador Wi-Fi USB (modelo, soporte AP) | — |
| LCD 7" (modelo, interfaz, resolución) | — |
| Fuente 5 V (amperaje medido) | — |
| Revisión HAT (E) | — |
