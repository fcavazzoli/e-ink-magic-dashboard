# Plan de desarrollo

> Basado en el [RFP §16–17](rfp.md#17-orden-de-implementación-recomendado), la [arquitectura](architecture.md), la [revisión de patrones](design-patterns.md) y la [revisión de 10 revisores](review-2026-12-04.md).
> Cada card indica qué ADR la bloquea. Una card bloqueada por un ADR **Pendiente** no se empieza hasta resolverlo.
> Orden aprobado por tano (2026-12-04): **primero algo visible**, después servidor y editor, y endurecer para contribuidores **antes** de invitar PRs externos. Lo postergado no se borra de la arquitectura: queda detrás del SDK y del renderer, invisible para los autores de plugins.

## Resumen

| Fase | Objetivo | Hardware | Bloqueada por |
|---|---|---|---|
| 0 | Spike de hardware: saber qué tenemos | Sí (tano) | — |
| 1 | En la PC: un PNG del widget `price`, servidor, editor y kit para contribuidores. Termina con el benchmark en la Pi | No (salvo 1.28 y 1.29, en la Pi) | — |
| 2 | MVP en Pi 2 con LCD y providers reales | Sí | Por card |
| 3 | E-paper real | Sí | ADR-0009 (validación en panel) |
| 4 | Botones reales e integraciones OAuth | Sí | ADR-0008, ADR-0014 |
| 5 | Portabilidad (Pi Zero 2 W u otra ARMv8) | Sí | ADR-0010 |

Las fases 0 y 1 corren en paralelo.

## Fase 0 — Spike de hardware

| Card | Resultado | Resuelve |
|---|---|---|
| 0.1 Identificar Pi 2, SO y probar Node 22 | Tabla de [`hardware/pinout.md`](hardware/pinout.md) completa; RAM base medida | ADR-0010 |
| 0.2 Verificar fuente 5 V | Amperaje medido; OK para energizar el HAT | RFP §18.4 |
| 0.3 Identificar LCD 7" y adaptador Wi-Fi | Modelo, interfaz, resolución, soporte AP | RFP §18.2, §18.3 |
| 0.4 Correr el demo oficial del HAT (E) | Foto del panel, tiempo real de refresh | ADR-0009 |
| 0.5 Medir los 6 colores reales del panel | `measuredRgb` guardado | ADR-0009, ADR-0012 |
| 0.6 Fixture índices → bytes del driver | Buffer de índices y bytes empaquetados guardados | ADR-0009 |
| 0.7 Probar módulos nativos en la Pi | `better-sqlite3` y `@resvg/resvg-js` cargan en Node 22 armv7 (prebuild o compilado) | ADR-0003, ADR-0004 |

## Fase 1 — En la PC

### 1A — Algo visible (primer PNG)

| # | Card | Criterio de aceptación |
|---|---|---|
| 1.1 | Monorepo Turborepo con Node 22, pnpm, versiones exactas y lockfile | `pnpm turbo build test typecheck lint` pasa con los paquetes de [architecture §4](architecture.md#4-estructura-del-repo) vacíos |
| 1.2 | CI en GitHub Actions | En un PR corre install congelado, lint, typecheck y test de lo afectado; usa `pull_request` (no `pull_request_target`), no expone secretos a forks, actions fijadas por SHA, gitleaks activo. Un PR con un token de prueba en `recordings/` falla. |
| 1.3 | `capabilities`: `defineCapability` + `market.quote` con ejemplos | Una consulta sin `currency` se normaliza con `USD` y produce la misma clave que una con `USD`; un dato sin `price` se rechaza nombrando el campo |
| 1.4 | `sdk/widget` mínimo: `defineWidget`, `slot`, `SlotState`, `ctx`, `fmt` | Un widget con un slot obligatorio en `error` produce el tile de error estándar sin llamar a `render` |
| 1.5 | Registro de fuentes y renderer: tiles con Satori + rasterizador, composición por `zIndex` | Mismo input → mismo frame; un widget que tira error produce su tile de error y el resto del frame no cambia; dos widgets superpuestos se componen en orden de `zIndex` |
| 1.6 | Widget `price` | Con el ejemplo completo y el mínimo, en tamaños mínimo/por defecto/máximo, se dibuja sin glifos faltantes y sólo con colores del tema |
| 1.7 | `sdk/provider` mínimo + provider mock automático por capability | El mock devuelve los ejemplos de la capability; una respuesta fuera de schema produce un `SlotState` en `error`, no un snapshot |
| 1.8 | `DisplayProfile` de archivo + comando `pnpm render <dashboard.json>` | Un dashboard JSON con `price` produce un PNG 800×480 en disco |

### 1B — Servidor

| # | Card | Criterio de aceptación |
|---|---|---|
| 1.9 | `core`: modelo de dashboard versionado | Un widget fuera del canvas se rechaza al escribir; al leer, un widget desconocido queda "no disponible" y se conserva al guardar |
| 1.10 | SQLite (`better-sqlite3`, WAL) + runner de migraciones + repositorio | CRUD sobrevive a un reinicio; una DB con `user_version` mayor que el código hace que el servidor no arranque con un mensaje claro |
| 1.11 | `Clock` con tiempo monotónico y de pared | Con reloj falso, un salto de +2 años del reloj de pared no acorta un cooldown en curso |
| 1.12 | Bus de eventos tipado | Un suscriptor que tira error (también asíncrono) no impide que los demás reciban el evento; los eventos llegan en orden y nunca de forma reentrante |
| 1.13 | Scheduler por demanda | Dos widgets con la misma clave → un fetch; con `maxAgeMs` de 15 min y cuota holgada, el dato nunca supera 15 min; dashboards inactivos no se piden a ritmo normal; sin red, no hay intentos |
| 1.14 | Coordinador con función de transición y política HAT E | Con reloj falso: 5 pedidos en 10 s → 1 refresh; un pedido a los 60 s del anterior espera hasta los 180 s; `sleep()` se llama aunque `present()` falle; nunca dos `present()` a la vez; renderiza con los snapshots del momento del refresh |
| 1.15 | Despachador de comandos mínimo (mapa tipo → handler) | `dashboard.next` en el último dashboard vuelve al primero y publica `dashboard.activated`; un comando destructivo con `confirmed: false` se rechaza |
| 1.16 | API: health por área, dashboards CRUD, `activate`, catálogo, `preview`, SSE; `Host`/`Origin`, sólo JSON, límites | Payload inválido → 400 y nada persistido; un `POST` con `Origin` ajeno → 403; después de un `PUT`, el SSE emite `dashboard.changed` con el id y sin datos; `POST /api/dashboards/:id/preview` devuelve el PNG |
| 1.17 | Dashboard de bienvenida en el primer arranque | Con la DB vacía, el servidor crea un dashboard de bienvenida y el PNG muestra la URL de administración |

### 1C — Editor

| # | Card | Criterio de aceptación |
|---|---|---|
| 1.18 | Lista de dashboards + canvas 800×480 con widgets en DOM (reset CSS de Satori, mismas fuentes, CSP estricta) | E2E (Playwright): crear dashboard, agregar `price`, moverlo, redimensionarlo, cambiar su capa, guardar, recargar y verlo igual |
| 1.19 | Formularios desde schemas (`z.toJSONSchema` + `@rjsf/core`) | Cambiar `changeWindow` en el formulario cambia el widget en el canvas y se persiste |
| 1.20 | Elegir provider por slot | El selector sólo ofrece providers cuyo manifiesto provee la capability del slot |
| 1.21 | Preview del servidor | El editor muestra el PNG del servidor; con el perfil HAT E, la preview cuantizada usa `toPalette` y la paleta medida (nominal hasta Fase 0) |
| 1.22 | Estados de datos | Un slot stale o en error se ve distinto en el canvas y el editor dice por qué |

### 1D — Listo para contribuidores (antes de invitar PRs externos)

| # | Card | Criterio de aceptación |
|---|---|---|
| 1.23 | Reglas ESLint de límites (`eslint-plugin-boundaries`, imports y globals) | Un widget que importa otro widget, usa `Date`, `fetch`, `fs` o `dangerouslySetInnerHTML` falla el lint; un provider que usa `fetch` global falla el lint |
| 1.24 | `http` del SDK con allowlist | Un pedido a un host no declarado, un redirect a otro host o a una IP privada, o una respuesta más grande que el tope fallan antes de llegar al provider; la credencial no aparece en logs ni en el error |
| 1.25 | `sdk/testing` + golden images en contenedor de CI | El kit detecta un widget que rompe con el ejemplo mínimo, un glifo faltante y un color fuera del tema; `pnpm golden:update` regenera en el contenedor; CI sube el diff visual |
| 1.26 | Generadores `turbo gen widget|provider|capability`, `pnpm preview`, `pnpm record` con redacción | El widget generado compila, pasa el kit y queda en el registro en orden alfabético sin pasos manuales |
| 1.27 | `docs/plugins.md`, `CONTRIBUTING.md`, plantilla de PR, CODEOWNERS, licencias de assets, `docs/security/threat-model.md` | Una persona que no escribió el SDK crea un widget nuevo siguiendo sólo la guía y abre un PR que pasa CI |
| 1.28 | **Benchmark en la Pi 2** con Node 22 | Tiempo por tile y por frame en frío, pico de RAM y latencia de la API durante el render, registrados. Cierra [ADR-0003](adr/0003-motor-y-proceso-de-render.md) |
| 1.29 | Artefacto de release armv7 e instalación con rollback | Instalar una versión con una migración que falla deja la Pi en la versión anterior con la DB restaurada ([ADR-0013](adr/0013-release-y-actualizaciones.md)) |

**Listo cuando:** el E2E "editar en el navegador → el servidor persiste → el coordinador renderiza → el perfil de archivo recibe el frame" corre offline en CI; la card 1.27 se verificó con una persona externa; ADR-0003 está cerrado.

## Fase 2 — MVP en Pi 2 con LCD

Cada card indica su bloqueo. Las que no tienen bloqueo pueden empezar apenas termina la Fase 1.

| # | Card | Bloqueada por | Criterio de aceptación |
|---|---|---|---|
| 2.1 | `DisplayProfile` LCD por `/dev/fb0` | Modelo de LCD (0.3) | El dashboard activo aparece en el LCD sin X ni Chromium |
| 2.2 | systemd: usuario sin privilegios, `Restart`, `WatchdogSec`, `MemoryMax`, apagado ordenado; journald con tope | — | Matar el proceso lo reinicia; un `SIGTERM` durante un refresh deja el panel en sleep |
| 2.3 | Espera de sincronización de hora | — | Hasta `time.synced` no hay polling ni cálculo de antigüedades |
| 2.4 | Monitor de red (`network.changed`) | — | Sin red el scheduler pausa; al volver pide lo vencido con jitter |
| 2.5 | Botones: función pura de debounce/pulsación + `ButtonInput` mock + asignación configurable | — | Una pulsación de 30 ms se ignora; una de 3 s en B4 emite `device.reboot` con `confirmed: true`; un pin reservado se rechaza al guardar (criterio de salida §15.3) |
| 2.6 | Auth de administración | ADR-0006 | Según el ADR |
| 2.7 | Vault + API y UI de conexiones (sólo metadatos al leer), `connection.delete` con confirmación | ADR-0006 | El secreto no aparece en la DB en claro, en respuestas, en logs ni en eventos; una API key inválida muestra el error en el editor (escenario 4) |
| 2.8 | Cuota y reintentos completos en el SDK (`cockatiel`) | — | Con CoinGecko en plan demo, el contador mensual nunca supera la cuota; un 429 respeta `Retry-After` |
| 2.9 | Provider CoinGecko `market.quote` + caché de imágenes para logos (licencia/atribución revisada) | 2.7, 2.8 | Pasa el kit de providers con respuestas grabadas |
| 2.10 | Capability `weather.current`, provider de clima y widget de clima | Elegir proveedor (RFP §18.9) | Pasa los kits |
| 2.11 | Comando `network.wifi.set` con rollback vía helper + UI de Wi-Fi | ADR-0006, ADR-0007 | Un SSID inválido restaura la red anterior (escenario 8) |
| 2.12 | IP/hostname visible y mDNS | ADR-0007 | Desde otra máquina de la LAN se llega al editor con la URL mostrada en pantalla |
| 2.13 | Export/import de dashboards sin secretos | RFP §18.15 | El archivo exportado no contiene secretos; al importar en otro dispositivo pide reasignar conexiones (escenario 9) |
| 2.14 | Métricas y diagnóstico (RFP §14) | — | `/api/health` muestra estado por área y la última actualización de cada slot |
| 2.15 | Docs: cableado, instalación, recuperación sin pantalla | — | Siguiendo sólo la doc se reinstala un dispositivo |
| 2.16 | Pruebas de fallas de red | — | Escenario 3 (sin internet, queda el último frame con estado stale) |

**Listo cuando:** se cumplen los criterios de salida del MVP del [RFP §15.3](rfp.md#153-criterios-de-salida-del-mvp-propuesta), salvo el adaptador Waveshare.

## Fase 3 — E-paper real

| # | Card | Criterio de aceptación |
|---|---|---|
| 3.1 | `toPalette` HAT E: difusión de error sólo fuera de paleta | El texto en colores del tema sale sin puntos de color; un logo con degradé se difumina |
| 3.2 | `encode` HAT E | El fixture de índices de la card 0.6 produce exactamente los bytes del driver |
| 3.3 | Adaptador SPI con `spi-device` y libgpiod: init, envío en chunks, BUSY con timeout, sleep, corte de PWR, re-init tras sleep | Un BUSY que nunca baja corta por timeout y el panel queda en sleep |
| 3.4 | Refresh de mantenimiento cada 24 h | Con reloj falso, sin cambios en 24 h se refresca una vez |
| 3.5 | Checklist manual de hardware por release | Escenarios 6, 7 y 10 verificados en el panel, respetando 180 s |

## Fase 4 — Botones reales e integraciones

- Adaptador libgpiod de botones según ADR-0008. Escenario 5.
- Estrategia `oauth2` del SDK sobre `oauth4webapi`, con refresh de a uno por conexión.
- GitHub (device flow o token personal), capability y widget de notificaciones.
- Gmail **sólo** después de resolver [ADR-0014](adr/0014-oauth-google-gmail.md).
- Auditoría persistida de comandos (`AuditEvent`) con poda.

## Fase 5 — Portabilidad

- Elegir placa ARMv8 (Pi Zero 2 W u otra) antes del EOL de Node 22 ([ADR-0010](adr/0010-plataforma-os-y-node.md)); artefacto arm64; medir. No afirmar compatibilidad sin test (RFP §19.14).

## Postergado (después del MVP)

Circuit breaker y caché del SDK, `fetchBatch`, caché de tiles (salvo que la pida el benchmark), presets de widgets, playground en DOM más allá de lo básico, actualización desde el editor, aislamiento de providers en otro proceso.

## Qué lleva cada PR

Según el RFP §19.15: alcance, contrato modificado, tests, riesgo de hardware y criterios de aceptación. Un PR de widget o provider incluye además capturas de `pnpm preview` y la licencia de sus assets.
