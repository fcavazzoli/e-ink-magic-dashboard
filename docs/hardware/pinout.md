# Pinout y cableado

> Fuente: driver oficial `waveshareteam/e-Paper` (`epdconfig.py`, `epd7in3e.py`) y la [wiki de Waveshare 7.3" e-Paper HAT (E)](https://www.waveshare.com/wiki/7.3inch_e-Paper_HAT_%28E%29_Manual).
> El RFP §2.2 no menciona GPIO 18 ni GPIO 7; el driver actual sí los usa (ver [revisión](../review-2026-12-04.md) F2).
> Confirmar orientación y tensión de la placa antes de energizar.

## Pines reservados por el HAT (E) — no usar para botones (INV-009)

| Señal | GPIO (BCM) | Pin físico | Nota |
|---|---|---|---|
| MOSI | 10 | 19 | SPI0 |
| SCLK | 11 | 23 | SPI0 |
| CE0 | 8 | 24 | Chip select del panel |
| CE1 | 7 | 26 | Lo toma el kernel al activar SPI |
| MISO | 9 | 21 | Parte de SPI0; no usar |
| DC | 25 | 22 | |
| RST | 17 | 11 | |
| BUSY | 24 | 18 | Activo en bajo |
| PWR | 18 | 12 | Alimentación del panel (driver actual) |
| VCC | — | 1 o 17 (3,3 V) / 2 o 4 (5 V) | Según revisión de placa |
| GND | — | GND | |

Evitar también GPIO 2 y 3 (pull-ups fijos de 1,8 kΩ, I²C) y GPIO 14 y 15 (UART).

## Conexión física

El HAT ocupa el header de 40 pines. Para cablear botones hay dos opciones:

1. Conectar el HAT con su **cable PH2.0 de 9 pines** en lugar de montarlo sobre el header. Deja el header libre.
2. Usar un **header apilable** (stacking header).

Se decide con la botonera ([ADR-0008](../adr/0008-botonera-y-reset.md)).

## Botones

**[PENDIENTE]** → [ADR-0008](../adr/0008-botonera-y-reset.md). Pines sugeridos (libres y sin funciones especiales): **GPIO 5, 6, 13, 26** (alternativas: 16, 20, 21). Cada botón va a GND, con pull-up interno configurado por libgpiod.

| Botón | GPIO (BCM) | Pin físico | Pull |
|---|---|---|---|
| B1 | 5 (sugerido) | 29 | pull-up interno |
| B2 | 6 (sugerido) | 31 | pull-up interno |
| B3 | 13 (sugerido) | 33 | pull-up interno |
| B4 | 26 (sugerido) | 37 | pull-up interno |

## Hardware a registrar en Fase 0

| Ítem | Valor |
|---|---|
| Revisión Pi 2 (v1.1 / v1.2) | — |
| Adaptador Wi-Fi USB (modelo, soporte AP) | — |
| LCD 7" (modelo, interfaz DSI/HDMI, resolución) | — |
| Fuente 5 V (amperaje medido) | — |
| Revisión HAT (E) | — |
| Colores medidos del panel (`measuredRgb`) | — |
