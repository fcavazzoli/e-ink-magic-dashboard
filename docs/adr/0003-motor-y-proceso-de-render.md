# ADR-0003 — Motor de render y proceso vs módulo

- **Estado:** Pendiente (requiere benchmark en Pi 2)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §3.1, §9.2, §18.7; INV-005, INV-016

## Contexto

Hay que convertir `dashboard + snapshots` en un frame estático 800×480 sin depender de un navegador abierto. La Pi 2 tiene 1 GB de RAM y CPU ARM de 32 bits; el RFP desaconseja Chromium como dependencia obligatoria.

## Lo que se decide ahora

- El contrato es fijo e independiente del motor: `renderDashboard(dashboard, snapshots, theme) → Frame` (rgb888, 800×480), determinista para la misma entrada.
- La Fase 1 implementa el contrato con el candidato más simple que corra en la PC de desarrollo, detrás de esa función. Cambiar de motor no debe tocar `core`, `server` ni `editor`.
- El render corre dentro de `apps/server` hasta que el benchmark diga lo contrario.

## Candidatos a medir

| Opción | A favor | En contra | A verificar en Pi 2 |
|---|---|---|---|
| Satori (JSX → SVG) + resvg-js (SVG → PNG) | Widgets escritos como JSX, cercanos al editor React; sin navegador | Subconjunto de CSS (flexbox); resvg-js es binario nativo | Que exista binario `linux-arm-gnueabihf` para la versión de Node elegida; tiempo y RAM por frame |
| `@napi-rs/canvas` (Skia) | API Canvas conocida, rápido | Widgets dibujados a mano, no reutiliza JSX | Binario armv7; RAM |
| Chromium headless | Máxima fidelidad con el editor | Pesado; desaconsejado por el RFP | Si arranca y en cuánto tiempo |
| Worker Python/Pillow | Pillow muy probado en ARM; demos Waveshare en Python | Segundo lenguaje en el repo | Sólo si las opciones Node fallan |

## Criterio de decisión

Medir en la Pi 2 real, con el dashboard de ejemplo de la Fase 1: tiempo de render, pico de RAM y si la API sigue respondiendo durante el render. Se elige la opción más simple que renderice en menos de ~10 s y no lleve el sistema a swap. Los umbrales los confirma tano.

## Preguntas abiertas

- Umbral aceptable de tiempo y RAM.
- Si el render bloquea la API, ¿worker thread o proceso aparte (`apps/display-agent`)?
