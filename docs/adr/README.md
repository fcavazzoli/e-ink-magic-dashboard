# Registro de decisiones (ADR)

Cada decisión de arquitectura, seguridad o hardware se registra acá antes de implementarse (RFP §18, §19.13).

## Estados

- **Aceptado**: confirmado por tano, por el RFP o por las reglas del proyecto. Se implementa.
- **Propuesto**: default reversible para avanzar. Se puede implementar, pero tano puede cambiarlo.
- **Pendiente**: falta un dato o una definición. **No se implementa** hasta que pase a Aceptado o Propuesto. Un ADR puede estar *Aceptado en parte*: lo aceptado se implementa y lo pendiente no.

Para cambiar una decisión, se crea un ADR nuevo que reemplaza al anterior y se marca el viejo como "Reemplazado por ADR-XXXX".

## Índice

| ADR | Tema | Estado | RFP §18 |
|---|---|---|---|
| [0001](0001-monorepo-turborepo.md) | Monorepo con Turborepo, TypeScript, pnpm, Vitest y dependencias fijadas | Aceptado (Turborepo, regla del proyecto; scope `@magicdashboard`, tano, 2026-12-04) / Propuesto (TypeScript, pnpm, Vitest, `allowBuilds`) | — |
| [0002](0002-estructura-de-paquetes.md) | Estructura de paquetes | Reemplazado por [ADR-0011](0011-widgets-y-providers-como-plugins.md) (2026-12-04) | — |
| [0003](0003-motor-y-proceso-de-render.md) | Motor de render y proceso vs módulo | Aceptado en parte (JSX con Satori, render por tile, contrato). Propuesto: rasterizador por defecto (`@resvg/resvg-js` detrás de un puerto), PNG con `fast-png` y umbrales del benchmark. Pendiente: elección final tras el benchmark en Pi 2 del final de la Fase 1 (rasterizador y proceso aparte) | 7 |
| [0004](0004-persistencia-y-secretos.md) | SQLite (`better-sqlite3`), durabilidad y cifrado de secretos | Propuesto (la política de backup y recuperación de claves sigue pendiente, RFP §18.15) | 15 (parcial) |
| [0005](0005-coordinador-de-refresh.md) | Coordinador de refresh, bus de eventos y comandos | Aceptado (tano, 2026-12-04). Propuesto: ventana de coalescing, reintentos y backoff | 13 (parcial) |
| [0006](0006-autenticacion-y-pairing.md) | Autenticación de administración, pairing y TLS en LAN | Pendiente | 10, 11 |
| [0007](0007-onboarding-wifi.md) | Onboarding y cambio de Wi-Fi, helper privilegiado | Pendiente | 3, 16 |
| [0008](0008-botonera-y-reset.md) | Botonera (opcional), GPIO y semántica de reset | Pendiente sólo la semántica de reset (y modelo de botonera y pines, cuando haya botones). Aceptado (tano, 2026-12-04): los botones son hardware opcional; los botones emiten comandos; GPIO con `gpiomon` (CLI de libgpiod v2), sin binding nativo. Propuesto: debounce 50 ms, pulsación larga 3 s, archivo de recuperación en la partición boot | 5, 12 |
| [0009](0009-formato-e6-hat-e.md) | Formato E6 y driver del HAT (E) | Propuesto (el formato se conoce por el código del driver oficial). Pendiente sólo la validación en el panel real (Fase 0: formato, tiempo de refresh, colores y `spi-device`) | 8 |
| [0010](0010-plataforma-os-y-node.md) | Raspberry Pi OS y versión de Node | Aceptado en parte (tano, 2026-12-04): **Raspberry Pi OS Trixie armhf** y **Node 22 LTS en la Pi 2**, con plan antes de su EOL. Pendiente: revisión de placa (Fase 0) y salida antes del EOL de Node 22 | 1, 6 |
| [0011](0011-widgets-y-providers-como-plugins.md) | Widgets y providers como plugins, SDK | Aceptado (tano, 2026-12-04). Reemplaza a [ADR-0002](0002-estructura-de-paquetes.md). Incluye las correcciones de la [revisión de 10 revisores](../review-2026-12-04.md). Propuesto: generación de formularios del editor (`z.toJSONSchema` + rjsf) | — |
| [0012](0012-display-profile.md) | DisplayProfile: familias compatibles por pantalla | Aceptado (tano, 2026-12-04). Propuesto: capacidades y diffBounds (ADR-0017) | — |
| [0013](0013-release-y-actualizaciones.md) | Release, actualización y rollback en la Pi | Propuesto | — |
| [0014](0014-oauth-google-gmail.md) | OAuth de Google para Gmail en un dispositivo de LAN | Pendiente | — |
| [0015](0015-paquete-types-y-dependencias.md) | Paquete types, fonts, plugin-testing y tabla de dependencias | Aceptado (tano, 2026-12-04) | — |
| [0016](0016-fuentes-y-temas.md) | Fuentes, emoji y valores de los temas | Propuesto | 14 (temas y tipografías) |
| [0017](0017-preparar-refresh-parcial.md) | Preparar el refresh parcial sin implementarlo | Propuesto | — |
| [0018](0018-defaults-de-implementacion-fase-1.md) | Defaults de implementación de Fase 1 | Propuesto | — |

Revisiones: [patrones de diseño](../design-patterns.md), [10 revisores](../review-2026-12-04.md).

## Decisiones pendientes sin ADR todavía

Del RFP §18, estas no bloquean la Fase 1 y se abren como ADR cuando llegue su fase:

| # | Tema | Cuándo se necesita |
|---|---|---|
| 1 | Modelo de Raspberry Pi Zero (la original no es viable; ver ADR-0010) | Fase 5 |
| 2 | Modelo, conexión y resolución del LCD 7" | Fase 0 (adapter LCD en Fase 2) |
| 4 | Fuente 5 V: amperaje y estabilidad | Fase 0, antes de energizar el HAT |
| 9 | Proveedor de clima, cuota y ubicación | Fase 2 |
| 13 | Intervalos finales de polling y refresh | Fase 2 (hay defaults propuestos en RFP §6.3) |
| 14 (resto) | Catálogo inicial de widgets y composición (temas y tipografías: [ADR-0016](0016-fuentes-y-temas.md)) | Fase 1 usa el widget `price`; se define en Fase 2 |
| 15 | Exportación, backup y recuperación de claves | Antes de implementar exportar/importar |

## Plantilla

```markdown
# ADR-XXXX — Título

- **Estado:** Propuesto | Aceptado | Aceptado en parte | Pendiente | Reemplazado por ADR-YYYY
- **Fecha:** AAAA-MM-DD
- **Relacionado:** RFP §…, INV-…

## Contexto
## Decisión
## Consecuencias
## Preguntas abiertas
```
