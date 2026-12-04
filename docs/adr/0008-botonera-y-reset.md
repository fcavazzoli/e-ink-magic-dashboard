# ADR-0008 — Botonera, GPIO y semántica de reset

- **Estado:** Pendiente
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §11, §18.5, §18.12; INV-009, INV-017, INV-018

## Contexto

Se quieren cuatro botones. El modelo, el cableado, los pines y la asignación final no están definidos. Se pidió un "hard reset" sin definir si es reboot, apagado forzado o borrado de datos.

## Lo que se decide ahora

- Pines prohibidos para botones: GPIO 8, 10, 11, 17, 24, 25 (HAT E). Ver [`../hardware/pinout.md`](../hardware/pinout.md).
- La lógica de botones (debounce, pulsación corta/larga, simultáneas) se escribe contra una interfaz `ButtonInput` y se testea con eventos simulados; el adaptador GPIO real llega en Fase 4.
- Un botón nunca dispara un refresh directo: llama a `RefreshCoordinator.requestRefresh()` (INV-007).
- "Reset" desde botones = **reinicio ordenado del SO** como default seguro. Nada de apagado forzado.
- Factory reset desde botones: **no se implementa** hasta que tano apruebe la política.

## Asignación propuesta (RFP §11)

| Botón | Corta | Larga |
|---|---|---|
| B1 | Dashboard anterior | — |
| B2 | Dashboard siguiente | — |
| B3 | Refresh manual | — |
| B4 | Estado/diagnóstico | Reinicio ordenado |

## Preguntas para tano

- Modelo de botonera y pines elegidos.
- ¿"Hard reset" significa reinicio ordenado, o también borrar configuración?
- Si hay factory reset: ¿qué borra (dashboards, conexiones, Wi-Fi, clave maestra) y con qué secuencia de botones?
