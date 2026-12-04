# ADR-0008 — Botonera, GPIO y semántica de reset

- **Estado:** Pendiente (botonera, pines y semántica de reset). Decidido: los botones emiten comandos; libgpiod como acceso a GPIO
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §11, §15.3, §18.5, §18.12; INV-009, INV-017, INV-018; [ADR-0005](0005-coordinador-de-refresh.md); [revisión](../review-2026-12-04.md) F2, F8

## Contexto

Se quieren cuatro botones. El modelo, el cableado, los pines y la asignación final no están definidos. Se pidió un "hard reset" sin definir si es reboot, apagado forzado o borrado de datos. El criterio de salida del MVP (RFP §15.3) pide navegación "por botones o GPIO mock".

## Lo que se decide ahora

- **Pines prohibidos:** GPIO 7, 8, 9, 10, 11, 17, 18, 24, 25 (HAT E y SPI), más 2, 3, 14, 15. La configuración de botones **rechaza** esos pines al guardarse (test de comportamiento). Ver [`../hardware/pinout.md`](../hardware/pinout.md).
- **Acceso a GPIO con libgpiod** (dispositivo de caracteres): `node-libgpiod` o, como respaldo, los comandos `gpiomon`/`gpioset`. `onoff`, `rpio` y `pigpio` están abandonados o usan sysfs, que ya no funciona bien en kernels nuevos. libgpiod además impide que dos procesos tomen la misma línea.
- **Un botón emite un comando** ([ADR-0005](0005-coordinador-de-refresh.md)). La asignación `(botón, tipo de pulsación) → Command` es **configuración**, editable desde el editor.
- **Entrada:** interfaz `ButtonInput` (eventos `press`/`release` con tiempo monotónico). Debounce, pulsación corta/larga y simultáneas se resuelven en una **función pura**, testeable con eventos simulados. El mock y esta función van en **Fase 2** (criterio de salida del MVP); el adaptador libgpiod real, en Fase 4.
- **Confirmación de destructivos desde botones:** la pulsación larga (umbral ≥ 3 s, a confirmar) **es** la confirmación; el adaptador emite el comando con `confirmed: true` sólo si se superó el umbral.
- "Reset" desde botones = `device.reboot` (**reinicio ordenado del SO**). Nada de apagado forzado.
- Factory reset: **no se implementa** hasta que tano apruebe la política.

## Asignación por defecto propuesta (RFP §11)

| Botón | Corta | Larga |
|---|---|---|
| B1 | `dashboard.prev` | — |
| B2 | `dashboard.next` | — |
| B3 | `display.refresh` | — |
| B4 | `device.showStatus` | `device.reboot` |

## Preguntas para tano

- Modelo de botonera, pines elegidos y si el HAT va con cable PH2.0 o header apilable.
- ¿"Hard reset" significa reinicio ordenado, o también borrar configuración?
- Si hay factory reset: ¿qué borra (dashboards, conexiones, Wi-Fi, clave maestra) y con qué secuencia de botones?
