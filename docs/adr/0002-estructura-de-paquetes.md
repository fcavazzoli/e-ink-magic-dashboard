# ADR-0002 — Estructura de paquetes y puertos/adaptadores

- **Estado:** Propuesto
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §3.4, INV-004, INV-010, INV-015; regla del proyecto "mantenerlo simple"

## Contexto

El RFP §3.4 propone una arquitectura hexagonal con ~13 paquetes (`domain`, `contracts`, `ui-renderer`, `provider-sdk`, `display-agent`, `adapters/*`, …) y aclara que es una recomendación, no una estructura aprobada. Lo importante es que dominio y contratos no dependan del hardware.

## Decisión

Mantener puertos y adaptadores, pero con 6 paquetes:

| Paquete | Contiene |
|---|---|
| `packages/core` | Dominio + contratos (antes `domain` + `contracts` + `provider-sdk`): tipos, schemas Zod, interfaces `ProviderAdapter`, `DisplayAdapter`, `Clock` |
| `packages/providers` | Adaptadores de proveedores (mock, CoinGecko, clima, GitHub, Gmail) |
| `packages/renderer` | `renderDashboard()`, paleta Spectra 6, dithering |
| `packages/display` | Adaptadores de salida (archivo PNG, LCD, Waveshare HAT E) |
| `apps/server` | API, persistencia, vault, scheduler, coordinador, botones (antes `server` + `display-agent` + `adapters/persistence` + `adapters/network`) |
| `apps/editor` | React |

La persistencia y la red no se separan en paquetes porque sólo `apps/server` las usa. Se extraen el día que otro consumidor las necesite.

## Alternativa descartada

Copiar el layout del RFP tal cual. Agrega paquetes con un solo consumidor, más `package.json`, más configuración de build y más saltos para leer el código, sin ganar aislamiento: el aislamiento real lo da que `core` no dependa de nada.

## Consecuencias

- `apps/server` arranca como un solo proceso. Si el render o el driver SPI necesitan proceso propio ([ADR-0003](0003-motor-y-proceso-de-render.md)), se agrega `apps/display-agent` reutilizando `renderer` y `display` sin cambios.
- Un proveedor nuevo es un archivo en `packages/providers` más su test de conformidad; no toca `core` salvo que agregue una capability nueva.
