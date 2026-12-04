# Registro de decisiones (ADR)

Cada decisión de arquitectura, seguridad o hardware se registra acá antes de implementarse (RFP §18, §19.13).

## Estados

- **Aceptado**: confirmado por tano, por el RFP o por las reglas del proyecto. Se implementa.
- **Propuesto**: default reversible para avanzar. Se puede implementar, pero tano puede cambiarlo.
- **Pendiente**: falta un dato o una definición. **No se implementa** hasta que pase a Aceptado o Propuesto.

Para cambiar una decisión, se crea un ADR nuevo que reemplaza al anterior y se marca el viejo como "Reemplazado por ADR-XXXX".

## Índice

| ADR | Tema | Estado | RFP §18 |
|---|---|---|---|
| [0001](0001-monorepo-turborepo.md) | Monorepo con Turborepo, pnpm y TypeScript | Aceptado (Turborepo) / Propuesto (pnpm) | — |
| [0002](0002-estructura-de-paquetes.md) | Estructura de paquetes y puertos/adaptadores | Propuesto | — |
| [0003](0003-motor-y-proceso-de-render.md) | Motor de render y proceso vs módulo | Pendiente (benchmark) | 7 |
| [0004](0004-persistencia-y-secretos.md) | SQLite y cifrado de secretos | Propuesto | 15 (parcial) |
| [0005](0005-coordinador-de-refresh.md) | Coordinador de refresh del display | Propuesto | 13 (parcial) |
| [0006](0006-autenticacion-y-pairing.md) | Autenticación de administración, pairing y TLS en LAN | Pendiente | 10, 11 |
| [0007](0007-onboarding-wifi.md) | Onboarding y cambio de Wi-Fi | Pendiente | 3, 16 |
| [0008](0008-botonera-y-reset.md) | Botonera, GPIO y semántica de reset | Pendiente | 5, 12 |
| [0009](0009-formato-e6-hat-e.md) | Formato E6 y driver del HAT (E) | Pendiente (Fase 0) | 8 |
| [0010](0010-plataforma-os-y-node.md) | Raspberry Pi OS y versión de Node | Pendiente (Fase 0) | 6 |

## Decisiones pendientes sin ADR todavía

Del RFP §18, estas no bloquean la Fase 1 y se abren como ADR cuando llegue su fase:

| # | Tema | Cuándo se necesita |
|---|---|---|
| 1 | Modelo de Raspberry Pi Zero | Fase 5 |
| 2 | Modelo, conexión y resolución del LCD 7" | Fase 0 (adapter LCD en Fase 2) |
| 4 | Fuente 5 V: amperaje y estabilidad | Fase 0, antes de energizar el HAT |
| 9 | Proveedor de clima, cuota y ubicación | Fase 2 |
| 13 | Intervalos finales de polling y refresh | Fase 2 (hay defaults propuestos en RFP §6.3) |
| 14 | Temas, tipografías y catálogo inicial de widgets | Fase 1 usa un tema mínimo; se define en Fase 2 |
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
