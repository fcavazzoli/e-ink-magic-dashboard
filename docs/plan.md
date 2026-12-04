# Plan de desarrollo

> Basado en el [RFP §16–17](rfp.md#17-orden-de-implementación-recomendado) y en la [arquitectura](architecture.md).
> Cada card indica qué ADR la bloquea. Una card bloqueada por un ADR **Pendiente** no se empieza hasta resolverlo.

## Resumen

| Fase | Objetivo | Necesita hardware | Bloqueada por |
|---|---|---|---|
| 0 | Spike de hardware: saber qué tenemos | Sí (tano) | — |
| 1 | Vertical slice en la PC: editar un dashboard y ver su PNG | No | — |
| 2 | MVP en Pi 2 con LCD | Sí | ADR-0003, 0006, 0007, 0010 |
| 3 | E-paper real | Sí | ADR-0009 |
| 4 | Botones e integraciones OAuth | Sí | ADR-0008 |
| 5 | Portabilidad a Pi Zero | Sí | Modelo de Pi Zero |

Las fases 0 y 1 pueden correr en paralelo: la 0 necesita a tano con la Pi; la 1 no necesita hardware.

## Fase 0 — Spike de hardware

Objetivo: reemplazar supuestos por datos antes de construir sobre ellos.

| Card | Resultado | Resuelve |
|---|---|---|
| Identificar Pi 2, SO y Node disponible | Tabla de [`hardware/pinout.md`](hardware/pinout.md) completa; versión de Node fijada | ADR-0010 |
| Verificar fuente 5 V | Amperaje medido; OK para energizar el HAT | RFP §18.4 |
| Identificar LCD 7" y adaptador Wi-Fi | Modelo, resolución, soporte AP | RFP §18.2, §18.3 |
| Habilitar SPI y correr demo oficial del HAT (E) | Foto del panel con el demo, tiempo real de refresh | ADR-0009 (paso 1) |
| Extraer formato E6 del demo | Paleta y packing documentados; imagen + bytes de referencia guardados como fixture | ADR-0009 |

**Listo cuando:** ADR-0009 y ADR-0010 pasan a Aceptado.

## Fase 1 — Vertical slice sin hardware

Objetivo: en la PC, crear un dashboard desde el navegador, guardarlo y obtener su PNG 800×480 con datos de un proveedor mock.

| # | Card | Criterio de aceptación (comportamiento) |
|---|---|---|
| 1.1 | Inicializar monorepo Turborepo (ADR-0001, 0002) | `pnpm turbo build test typecheck` pasa en un repo con los 6 paquetes vacíos |
| 1.2 | Schemas de dashboard y widget en `core` | Un dashboard válido se parsea; uno con widget fuera del canvas 800×480 o `kind` desconocido se rechaza con un error que nombra el campo |
| 1.3 | Contrato `ProviderAdapter` + proveedor mock + test de conformidad | El mock pasa la suite de conformidad (ok, error, stale); la suite falla contra un adaptador que devuelve datos fuera de schema |
| 1.4 | SQLite + migraciones + repositorio de dashboards (ADR-0004) | Crear, editar, borrar y listar sobreviven un reinicio del proceso; un documento `schemaVersion` viejo se migra al leerse |
| 1.5 | API de dashboards (`/api/health`, CRUD, `activate`) | Payload inválido → 400 y nada persistido; CRUD de punta a punta con la DB real en un archivo temporal |
| 1.6 | Scheduler de polling con snapshots | Dos widgets con el mismo recurso generan un solo fetch; un error deja el último dato válido marcado stale |
| 1.7 | `renderDashboard()` con un motor candidato (ADR-0003) | Misma entrada → mismos bytes; golden image por widget en estados ok/stale/error |
| 1.8 | `DisplayAdapter` de archivo PNG | El coordinador escribe el PNG del dashboard activo |
| 1.9 | `RefreshCoordinator` (ADR-0005) | Con reloj falso: pedidos coalescidos, cooldown respetado, `sleep()` llamado aunque `present()` falle, sin dos `present()` simultáneos |
| 1.10 | Editor: lista de dashboards + canvas 800×480 + agregar/mover widget | E2E (Playwright): crear dashboard, agregar widget, guardar, recargar la página y verlo igual |
| 1.11 | Editor: preview | El editor muestra el PNG que genera el servidor para ese dashboard |

**Listo cuando:** el escenario E2E "editar en el navegador → servidor persiste → PNG generado" corre offline en CI (RFP §15.1 E2E).

## Fase 2 — MVP LCD en Pi 2

Bloqueada por ADR-0003 (benchmark), ADR-0006 (auth), ADR-0007 (Wi-Fi), ADR-0010 (Node).

- Benchmark del renderer en la Pi 2 → cerrar ADR-0003.
- Vault de credenciales cifradas + API de conexiones (sólo metadatos en lecturas).
- Proveedor CoinGecko `market.quote`.
- Proveedor de clima (elegir proveedor: RFP §18.9).
- Adapter LCD 7".
- Auth de administración (según ADR-0006).
- Gestor Wi-Fi con rollback vía helper (según ADR-0007).
- Units systemd + script de instalación (`turbo prune server`).
- Health, logs sin secretos, diagnóstico.
- Escenarios RFP §15.2: 1, 2, 3, 4, 9.

**Listo cuando:** se cumplen los criterios de salida del MVP del [RFP §15.3](rfp.md#153-criterios-de-salida-del-mvp-propuesta), salvo el adaptador Waveshare.

## Fase 3 — E-paper real

- Paleta Spectra 6 + dithering en `renderer`, con preview cuantizada en el editor.
- Encoder E6 validado contra los bytes de referencia de la Fase 0.
- Driver SPI del HAT (E): init, BUSY con timeout, sleep, re-init tras deep sleep.
- Refresh de mantenimiento cada 24 h.
- Escenarios RFP §15.2: 6, 7, 10.

## Fase 4 — Interacciones e integraciones

- Botonera GPIO (según ADR-0008). Escenario RFP §15.2: 5.
- GitHub notifications (token con scopes mínimos).
- OAuth Google + Gmail unread summary.
- Reinicio ordenado y recuperación. Escenario RFP §15.2: 8.

## Fase 5 — Portabilidad

- Elegir modelo de Pi Zero, medir, ajustar build. No afirmar compatibilidad sin test (RFP §19.14).

## Qué lleva cada PR

Según el RFP §19.15, la descripción de cada PR indica: alcance, contrato modificado, tests, riesgo de hardware y criterios de aceptación.
