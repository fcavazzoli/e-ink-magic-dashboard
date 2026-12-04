# ADR-0008 — Botonera, GPIO y semántica de reset

- **Estado:** Pendiente sólo la semántica de reset (y modelo de botonera y pines, cuando haya botones). Aceptado (tano, 2026-12-04): los botones son hardware opcional; los botones emiten comandos; GPIO con `gpiomon` (CLI de libgpiod v2), sin binding nativo. Propuesto: debounce 50 ms, pulsación larga 3 s, archivo de recuperación en la partición boot
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §11, §15.3, §18.5, §18.12; INV-009, INV-017, INV-018; [ADR-0005](0005-coordinador-de-refresh.md), [ADR-0007](0007-onboarding-wifi.md), [ADR-0010](0010-plataforma-os-y-node.md); [pinout](../hardware/pinout.md); [revisión](../review-2026-12-04.md) F2, F8

## Contexto

Se quieren cuatro botones, pero **hoy no hay botonera** (tano, 2026-12-04). El modelo, el cableado, los pines y la asignación final no están definidos. Se pidió un "hard reset" sin definir si es reboot, apagado forzado o borrado de datos. El criterio de salida del MVP (RFP §15.3) pide navegación "por botones o GPIO mock".

## Lo que se decide ahora

- **Los botones son hardware opcional** (tano, 2026-12-04). Nada del camino crítico depende de ellos:
  - Sin botones configurados, la raíz de composición conecta un `ButtonInput` que no hace nada y **nunca lanza `gpiomon`**.
  - Cada acción de un botón ya es un comando ([ADR-0005](0005-coordinador-de-refresh.md)), así que también se puede disparar desde el editor y la API: `dashboard.next`, `dashboard.prev`, `display.refresh`, `device.showStatus`.
  - Cada procedimiento de recuperación o reset dice su camino **con botones y sin botones** (tabla de abajo).
- **Pines:** la lista única de pines que se rechazan al guardar y de pines con aviso está en [`../hardware/pinout.md`](../hardware/pinout.md). La configuración de botones aplica esa lista (test de comportamiento).
- **Acceso a GPIO con `gpiomon`** (CLI de libgpiod v2; Raspberry Pi OS Trixie trae libgpiod 2.2.1, [ADR-0010](0010-plataforma-os-y-node.md)) como **proceso hijo con argumentos fijos** (`execFile`, nunca shell), leyendo los eventos de flanco de su salida. **Sin binding nativo:** `node-libgpiod` quedó descartado porque sólo soporta libgpiod 1.x. `onoff`, `rpio` y `pigpio` están abandonados o usan sysfs, que ya no funciona bien en kernels nuevos. libgpiod además impide que dos procesos tomen la misma línea. Los argumentos exactos se fijan en la card 0.9 (opcional, sólo si hay botones).
- **Un botón emite un comando** ([ADR-0005](0005-coordinador-de-refresh.md)). La asignación `(botón, tipo de pulsación) → Command` es **configuración**, editable desde el editor.
- **Entrada:** el adaptador de `gpiomon` produce flancos crudos (`press`/`release` con tiempo monotónico). Una **función pura** resuelve debounce, pulsación corta/larga y simultáneas, testeable con eventos simulados. El puerto `ButtonInput` que ve el servidor entrega ya los eventos clasificados: `start(onEvent)`, `stop()`, con eventos `{ button, kind: 'short' | 'long' }`. El mock y esta función van en **Fase 2**, fuera del camino crítico del MVP; el adaptador con `gpiomon`, en Fase 4.
- **[PROPUESTA] Tiempos:** debounce de **50 ms**; pulsación larga desde **3 s**.
- **Confirmación de destructivos desde botones:** la pulsación larga **es** la confirmación; el adaptador emite el comando con `confirmed: true` sólo si se superó el umbral. Emitir `device.reboot` necesita además [ADR-0006](0006-autenticacion-y-pairing.md).
- "Reset" desde botones = `device.reboot` (**reinicio ordenado del SO**). Nada de apagado forzado.
- Factory reset: **no se implementa** hasta que tano apruebe la política.

## Recuperación con y sin botones

| Procedimiento | Con botones | Sin botones |
|---|---|---|
| Cambiar de dashboard, refrescar, ver estado | B1–B4 (tabla de abajo) | Editor o `POST /api/commands` |
| Reinicio ordenado | B4 largo → `device.reboot` | Editor (cuando exista [ADR-0006](0006-autenticacion-y-pairing.md)) o `sudo reboot` por SSH |
| Recuperar acceso de red (Wi-Fi mal configurado) | — (pendiente, [ADR-0007](0007-onboarding-wifi.md)) | **[PROPUESTA]** archivo en la partición boot de la SD, leído al arrancar ([ADR-0007](0007-onboarding-wifi.md), opción 3); si no alcanza, re-flashear la SD |
| Factory reset | Pendiente (secuencia a definir) | Pendiente; mientras tanto, re-flashear la SD |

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
