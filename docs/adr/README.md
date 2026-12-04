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
| [0001](0001-monorepo-turborepo.md) | Monorepo con Turborepo, TypeScript, pnpm, Vitest y dependencias fijadas | Aceptado (Turborepo) / Propuesto (resto) | — |
| [0002](0002-estructura-de-paquetes.md) | Estructura de paquetes | Reemplazado por 0011 | — |
| [0003](0003-motor-y-proceso-de-render.md) | Motor de render y proceso vs módulo | Aceptado en parte (Satori, tiles). Pendiente: rasterizador y proceso (benchmark 1.28) | 7 |
| [0004](0004-persistencia-y-secretos.md) | SQLite (`better-sqlite3`), durabilidad y cifrado de secretos | Propuesto | 15 (parcial) |
| [0005](0005-coordinador-de-refresh.md) | Coordinador de refresh, bus de eventos y comandos | Aceptado | 13 (parcial) |
| [0006](0006-autenticacion-y-pairing.md) | Autenticación de administración, pairing y TLS en LAN | Pendiente (con defensas interinas) | 10, 11 |
| [0007](0007-onboarding-wifi.md) | Onboarding y cambio de Wi-Fi, helper privilegiado | Pendiente (helper propuesto) | 3, 16 |
| [0008](0008-botonera-y-reset.md) | Botonera, GPIO y semántica de reset | Pendiente (botones → comandos y libgpiod, decididos) | 5, 12 |
| [0009](0009-formato-e6-hat-e.md) | Formato E6 y driver del HAT (E) | Propuesto (validar en panel, Fase 0) | 8 |
| [0010](0010-plataforma-os-y-node.md) | Raspberry Pi OS y versión de Node | Aceptado en parte (Node 22). Pendiente: SO y salida antes del EOL | 1, 6 |
| [0011](0011-widgets-y-providers-como-plugins.md) | Widgets y providers como plugins, SDK | Aceptado | — |
| [0012](0012-display-profile.md) | DisplayProfile: familias compatibles por pantalla | Aceptado | — |
| [0013](0013-release-y-actualizaciones.md) | Release, actualización y rollback en la Pi | Propuesto | — |
| [0014](0014-oauth-google-gmail.md) | OAuth de Google para Gmail en un dispositivo de LAN | Pendiente | — |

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
| 14 | Temas, tipografías y catálogo inicial de widgets | Fase 1 usa el tema del `DisplayProfile` y el widget `price`; se define en Fase 2 |
| 15 | Exportación, backup y recuperación de claves | Antes de implementar exportar/importar |

## Plantilla

```markdown
# ADR-XXXX — Título

- **Estado:** Propuesto | Aceptado | Pendiente | Reemplazado por ADR-YYYY
- **Fecha:** AAAA-MM-DD
- **Relacionado:** RFP §…, INV-…

## Contexto
## Decisión
## Consecuencias
## Preguntas abiertas
```
