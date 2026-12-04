# Plan de desarrollo

> Basado en el [RFP §16–17](rfp.md#17-orden-de-implementación-recomendado), la [arquitectura](architecture.md), la [revisión de patrones](design-patterns.md) y la [revisión de 10 revisores](review-2026-12-04.md).
> Cada card indica qué la bloquea: otra card, un ADR o un dato del RFP. Una card bloqueada por un ADR **Pendiente** no se empieza hasta resolverlo. Una card que depende de un ADR **Propuesto** se puede hacer: usa un default reversible que tano puede cambiar.
> Orden aprobado por tano (2026-12-04): **primero algo visible**, después servidor y editor, y endurecer para contribuidores **antes** de invitar PRs externos. Lo postergado no se borra de la arquitectura: queda detrás del SDK y del renderer, invisible para los autores de plugins.
> Todo default marcado **[PROPUESTA]** se puede cambiar sin rehacer la card.

## Numeración

Renumerado el 2026-12-04; la revisión usa la numeración anterior. Equivalencias (antes → ahora):

| Antes | Ahora | Antes | Ahora | Antes | Ahora | Antes | Ahora |
|---|---|---|---|---|---|---|---|
| 1.1 | 1.1 | 1.9 | 1.12 | 1.17 | 1.27 | 1.25 | 1.35 |
| 1.2 | 1.2 | 1.10 | 1.14 | 1.18 | 1.29 | 1.26 | 1.36 |
| 1.3 | 1.6 | 1.11 | 1.5 | 1.19 | 1.30 | 1.27 | 1.37 |
| 1.4 | 1.8 | 1.12 | 1.15 | 1.20 | 1.31 | 1.28 | 1.40 |
| 1.5 | 1.10 (fuentes → 1.7) | 1.13 | 1.21 | 1.21 | 1.32 | 1.29 | 1.41 |
| 1.6 | 1.11 | 1.14 | 1.22 | 1.22 | 1.33 | 2.5 | 2.18 |
| 1.7 | 1.9 | 1.15 | 1.23 | 1.23 | 1.4 | 2.6–2.9 | 2.5–2.8 |
| 1.8 | 1.13 | 1.16 | 1.25 (health → 2.14) | 1.24 | 1.17 | 2.10 | 2.9 |
| 2.15 | 2.15 + 2.16 | 2.16 | 2.17 | 3.1 | 1.7 | 3.2, 3.3 | 3.1, 3.2 |
| 3.4 | 1.22 | 3.5 | 3.3 | | | | |

Mismo número (el contenido puede cambiar): 0.1–0.6, 2.1–2.4, 2.11–2.14. La caché de imágenes de la vieja 2.9 pasa a 1.20.

## Resumen

| Fase | Objetivo | Hardware | Bloqueada por |
|---|---|---|---|
| 0 | Spike de hardware: saber qué tenemos | Sí (tano) | — |
| 1 | En la PC: un PNG del widget `price`, servidor, editor y kit para contribuidores. Termina con el artefacto armv7 y el benchmark en la Pi | No (salvo 1.39–1.41, en la Pi) | Por card |
| 2 | MVP en Pi 2 con LCD y providers reales | Sí | Por card |
| 3 | E-paper real | Sí | ADR-0009 (validación en panel), 0.8 |
| 4 | Botones (opcionales) e integraciones OAuth | Sí | ADR-0008, ADR-0014 |
| 5 | Portabilidad (Pi Zero 2 W u otra ARMv8) | Sí | ADR-0010 |

Las fases 0 y 1 corren en paralelo. Los botones físicos son **opcionales** (tano no tiene hoy): nada del camino crítico ni de la salida del MVP depende de ellos.

## Fase 0 — Spike de hardware

| Card | Resultado | Resuelve |
|---|---|---|
| 0.1 Identificar Pi 2, instalar Raspberry Pi OS **Trixie armhf** y probar Node 22 (binario oficial `linux-armv7l`) | Tabla de [`hardware/pinout.md`](hardware/pinout.md) completa; RAM base y versión de glibc medidas | ADR-0010 |
| 0.2 Verificar fuente 5 V | Amperaje medido; OK para energizar el HAT | RFP §18.4 |
| 0.3 Identificar LCD 7" y adaptador Wi-Fi | Modelo, interfaz, resolución, soporte AP | RFP §18.2, §18.3 |
| 0.4 Correr el demo oficial del HAT (E) | Foto del panel, tiempo real de refresh medido (no asumido) | ADR-0009 |
| 0.5 Medir los 6 colores reales del panel | `measuredRgb` guardado | ADR-0009, ADR-0012 |
| 0.6 Fixture índices → bytes del driver | Buffer de índices y bytes empaquetados guardados | ADR-0009 |
| 0.7 Módulos nativos (`better-sqlite3`, `@resvg/resvg-js`, `spi-device`) compilan en el contenedor QEMU `arm32v7` Trixie y cargan en la Pi | Los tres hacen `require` sin error en Node 22 de la Pi con el binario salido del contenedor; receta del contenedor guardada en `infra/` | ADR-0003, ADR-0004, ADR-0013 |
| 0.8 `spi-device` + `gpioset --interactive`/`gpiomon` manejan el panel en Node 22 armhf | Un script Node manda init, un frame de prueba y sleep (RST, DC y PWR por `gpioset`, BUSY por `gpiomon` con timeout), y el panel lo muestra. Si falla, se documenta el driver Python oficial como fallback y por qué | ADR-0009 |
| 0.9 **Opcional** (sólo si hay botones): `gpiomon` (libgpiod v2) lee un botón | Una pulsación en un pin no reservado aparece como evento de `gpiomon` con argumentos fijos. Nada depende de esta card | ADR-0008 |
| 0.10 **Opcional**: probar la ventana (comando 0x83) en el HAT (E), respetando 180 s entre refreshes | Tiempo de refresh parcial, deriva de color después de 1, 3 y 5 parciales, y ghosting, registrados con fotos. Nada depende de esta card | [ADR-0017](adr/0017-preparar-refresh-parcial.md) |

## Fase 1 — En la PC

### 1A — Algo visible (primer PNG)

| # | Card | Bloqueada por | Criterio de aceptación |
|---|---|---|---|
| 1.1 | Monorepo Turborepo: Node 22, pnpm con `allowBuilds` en `pnpm-workspace.yaml`, scope `@magicdashboard`, versiones exactas y lockfile | ADR-0001 (Propuesto en parte) | `pnpm install --frozen-lockfile` y `pnpm turbo build test typecheck lint` pasan con los paquetes de [architecture §4](architecture.md#4-estructura-del-repo) vacíos; un paquete con script de instalación que no está en `allowBuilds` no lo ejecuta |
| 1.2 | CI en GitHub Actions + Renovate + chequeo de licencias de assets + chequeo de plugins + gitleaks | 1.1 | En un PR corre install congelado, lint, typecheck y test de lo afectado; usa `pull_request` (no `pull_request_target`), no expone secretos a forks, actions fijadas por SHA. Falla un PR que: agrega un token de prueba en `recordings/`; agrega un archivo en `assets/` sin licencia declarada; quita un widget o provider, o sube su versión, sin migración ni fixture de la versión anterior. Renovate abre PRs que pasan por la misma CI |
| 1.3 | `packages/types` (`@magicdashboard/types`): compilar el bloque de [architecture §5](architecture.md#5-contratos-centrales) | 1.1, [ADR-0015](adr/0015-paquete-types-y-dependencias.md) | El bloque compila con `tsc --strict --exactOptionalPropertyTypes`; `dashboardSchema` rechaza un dashboard con `schemaVersion` distinto de 1, un fondo que no es un token del tema o un `zIndex` fuera de 0–999, nombrando el campo |
| 1.4 | Reglas ESLint de límites (`eslint-plugin-boundaries`, `no-restricted-imports`, `no-restricted-globals`) | 1.1 | Con fixtures de lint: falla un widget que importa otro widget, o usa `Date`, `fetch`, `fs`, `process` o `dangerouslySetInnerHTML`, o un `src`/`url()` que no viene de `assets`; falla un provider que usa `fetch` global; falla un `manifest.ts` que importa código de red; falla el editor si importa el runtime de providers o `display/adapters` |
| 1.5 | `Clock`: tiempo monotónico, de pared, `bootId` y `uptimeMs`; reloj falso para tests | 1.3 | Con reloj falso, un salto de +2 años del reloj de pared no acorta un cooldown en curso; el reloj real lee `bootId` de `/proc/sys/kernel/random/boot_id` y `uptimeMs` de `/proc/uptime` (fuentes inyectables: el test usa archivos de prueba); la verificación en la Pi de que `bootId` no cambia al reiniciar el proceso queda en el checklist de hardware |
| 1.6 | `capabilities`: `defineCapability`, `snapshotKey()` + `market.quote` con ejemplos `full` y `minimal` | 1.3 | Una consulta sin `currency` se normaliza con `USD` y produce la misma clave que una con `USD`; dos consultas con las mismas claves en distinto orden producen la misma clave (JSON canónico con claves ordenadas); un dato sin `price` se rechaza nombrando el campo; los ejemplos `full` y `minimal` validan contra el schema |
| 1.7 | Fuentes y temas (`packages/fonts`) + partes puras del perfil HAT E en `display` (paleta nominal, tema, `toPalette`, política de refresh) | 1.3, [ADR-0016](adr/0016-fuentes-y-temas.md) (Propuesto), ADR-0009 (Propuesto), ADR-0012 | La fuente subset (Inter **[PROPUESTA]**) tiene todos los glifos de latín extendido y `₿ ° ▲ ▼`; el chequeo de licencias de 1.2 falla si falta su archivo OFL. El tema de archivo y el del HAT E definen los 7 tokens, y cada token del HAT E es un color de la paleta nominal. `toPalette` HAT E: el texto en colores del tema sale sin puntos de color; un logo con degradé se difumina (difusión de error sólo fuera de paleta). La política HAT E es `{ minIntervalMs: 180000, maxPartialsBeforeFull: 0 }` y `capabilities: { partial: false }`. `display` (`.`) se importa en un build de navegador sin APIs de Node |
| 1.8 | `sdk/widget`: `defineWidget`, sobrecargas de `slot` (obligatorio, `optional`, múltiple), tiles estándar, `StaleBadge`, `fmt`, indicador de reloj no sincronizado | 1.6 | Un slot obligatorio en `unbound`, `loading` o `error` produce su tile estándar sin llamar a `render`; un slot `optional` recibe cualquier estado; un slot múltiple recibe un arreglo de `SlotState`; leer `.value` de un slot opcional sin descartar los otros estados no compila (test de tipos); un slot `stale` con `lastError` muestra `StaleBadge` con hora absoluta, nunca "hace N min"; con `ctx.now = null`, aparece el indicador fijo "hora no sincronizada" y `fmt` no imprime antigüedades; `fmt` formatea un precio según `locale` y `timeZone` |
| 1.9 | `sdk/provider` + `sdk/manifest` (sin runtime) + provider mock automático por capability | 1.6 | El mock `mock:<capability>` devuelve el ejemplo `full`, y el `minimal` con la opción `variant: 'minimal'`; una respuesta fuera de schema produce un `SlotState` `error` con código `schema`, no un snapshot; cada `ProviderError` llega al widget como `SlotError`: 401/403 → `auth`, 429 → `rate_limited`, timeout → `timeout`, falla de red → `network`, 5xx → `upstream`, schema → `schema`, el resto → `unknown`. El `http` se inyecta: su implementación con allowlist es 1.17 |
| 1.10 | Renderer: tiles con Satori + puerto `rasterize(svg) → rgba` (default `@resvg/resvg-js`), PNG con `pngjs`, composición por `zIndex`, lista permitida de elementos y atributos | 1.7, 1.8, ADR-0003 (Propuesto) | En el mismo proceso, el mismo input dos veces da los mismos bytes; un widget que tira error produce su tile de error y el resto del frame no cambia; dos widgets superpuestos se componen por `zIndex` (desempate por `instanceId`); un elemento o atributo fuera de la lista, o una imagen que no viene de `assets`, da tile de error. Exporta los chequeos de cobertura de glifos y de colores del tema (los reusa `plugin-testing`): un texto con un glifo faltante se reporta con el carácter; un color fuera del tema se reporta |
| 1.11 | Widget `price` | 1.10, 1.9 | Con los ejemplos `full` y `minimal`, en tamaños mínimo/por defecto/máximo, se dibuja sin glifos faltantes y sólo con colores del tema (chequeos de 1.10) |
| 1.12 | `core`: validación de dashboards con `WidgetRegistry` inyectado | 1.3, 1.8 | Con un registro de prueba (sin importar `widgets`): un `widgetType` desconocido al leer queda "no disponible" y se conserva al guardar; un tamaño fuera de `size.min`/`size.max`, una caja que sale del canvas 800×480 o bindings que no coinciden con los slots se rechazan al escribir, nombrando el widget |
| 1.13 | `DisplayProfile` de archivo + `diffBounds` + comando `pnpm render <dashboard.json> --now <iso>` | 1.10, 1.11, 1.12, 1.9, 1.7 | `pnpm render ejemplo.json --now 2026-12-04T12:00:00Z` produce un PNG 800×480 con `price` y datos del mock; dos corridas dan los mismos bytes; `--profile hat-e` produce el PNG cuantizado con la paleta nominal. El CLI usa `renderDashboard` + `toPalette`/`encode` y nunca crea un adaptador (lint). `diffBounds` de dos frames iguales es `null`; con un píxel distinto es un `Rect` de 1×1 |

### 1B — Servidor

| # | Card | Bloqueada por | Criterio de aceptación |
|---|---|---|---|
| 1.14 | SQLite (`better-sqlite3`, WAL) + runner de migraciones + repositorio | 1.12, ADR-0004 (Propuesto) | CRUD sobrevive a un reinicio; una DB con `user_version` mayor que el código hace que el servidor no arranque con un mensaje claro |
| 1.15 | Bus de eventos tipado | 1.3 | Un suscriptor que tira error (también asíncrono) no impide que los demás reciban el evento; los eventos llegan en orden y nunca de forma reentrante |
| 1.16 | Logger con redacción (pino **[PROPUESTA]**, [ADR-0018](adr/0018-defaults-de-implementacion-fase-1.md)) | 1.1 | Un request a `/connections` o `/network/wifi` se loguea sin cuerpo; un error que contiene un header `Authorization` o un campo de credencial sale redactado; cada línea de un pedido o render lleva su id de job o de render |
| 1.17 | `http` del SDK con allowlist | 1.9, 1.16 | Un pedido a un host no declarado, un redirect a otro host o a una IP privada, o una respuesta más grande que el tope fallan antes de llegar al provider; la credencial no aparece en logs ni en el error |
| 1.18 | `DeviceSettings`: dashboard activo y orden de dashboards | 1.14, 1.15 | El dashboard activo y el orden sobreviven a un reinicio; borrar el dashboard activo activa el siguiente del orden y publica `dashboard.activated` **[PROPUESTA]**; un dashboard nuevo se agrega al final del orden |
| 1.19 | Store de snapshots | 1.14, 1.15, 1.6, 1.5, 1.12 | Un pedido exitoso con el mismo dato actualiza `fetchedAt` sin reescribir el dato; una respuesta con `seq` menor no pisa una más nueva; un pedido que falla conserva el valor y guarda `lastError` (el slot se ve `stale` con `lastError`); `snapshot.updated` se publica sólo si cambió el hash o si vuelve de stale a fresco; con reloj falso, `snapshot.stale` se publica cuando la antigüedad supera el menor `maxAgeMs` de los widgets que usan la clave, y nunca con el reloj no sincronizado |
| 1.20 | Caché de imágenes | 1.17, 1.19 | Una `ImageRef` de un host fuera de los `hosts` del provider que la trajo no se descarga y el widget se dibuja sin ella; una imagen grande queda achicada al tamaño máximo de tile; al superar el tope, sale la menos usada (LRU); `assets.resolve` devuelve un data URI ya cargado, sin red durante el render; la caché sobrevive a un reinicio. Decode y resize con el mismo puerto `rasterize` del renderer (un SVG con `<image>` al tamaño destino; resvg lee PNG, JPEG, GIF y WebP), sin otra dependencia nativa ([ADR-0018](adr/0018-defaults-de-implementacion-fase-1.md), Propuesto) |
| 1.21 | Scheduler por demanda con puertos `NetworkStatus` y `TimeSync` falsos | 1.19, 1.18, 1.17, 1.9, 1.12 | Dos widgets con la misma clave → un fetch; con `maxAgeMs` de 15 min y cuota holgada, el dato nunca supera 15 min; con cuota corta, el intervalo se estira y se emite un aviso; dashboards inactivos no se piden a ritmo normal; al activar un dashboard, sus claves vencidas se piden enseguida; sin red no hay intentos y al volver se piden las vencidas con jitter; sin `time.synced` no hay polling |
| 1.22 | Coordinador: `transition()` pura según [ADR-0005](adr/0005-coordinador-de-refresh.md), con política HAT E y refresh de mantenimiento cada 24 h | 1.5, 1.13, 1.10, 1.15, ADR-0005 (valores Propuestos), ADR-0017 (Propuesto) | Con reloj falso y eventos, sin hardware: 5 pedidos en 10 s **[PROPUESTA]** → 1 refresh; un pedido a los 60 s del fin del último `present()` espera hasta los 180 s; un frame igual al último presentado no refresca y no consume cooldown; un `present()` que falla sí lo consume; un pedido manual y el de mantenimiento refrescan aunque el frame sea igual; sin cambios en 24 h hay un refresh de mantenimiento; `sleep()` se llama en todos los caminos, también en error; si `sleep()` falla, se corta PWR; reintentos a 180/360/720 s **[PROPUESTA]** y después `DEGRADED`, del que sale con un refresh exitoso o un pedido manual; nunca dos `present()` a la vez; renderiza con los snapshots del momento del refresh; regla de arranque: con otro `bootId`, el primer refresh espera a `uptimeMs ≥ minIntervalMs`; `SIGTERM` durante `present()` lo termina y duerme, si no duerme enseguida; un `present()` fallido invalida el último frame y el siguiente es completo |
| 1.23 | Despachador de comandos (mapa tipo → handler) | 1.15, 1.18 | `dashboard.next` en el último dashboard vuelve al primero y publica `dashboard.activated`; el handler de `display.refresh` publica `refresh.requested { force: true }`; un comando destructivo **de prueba** (sólo en tests) con `confirmed: false` se rechaza y su handler no corre; `command.issued` nunca lleva `psk` |
| 1.24 | Raíz de composición del servidor | 1.14, 1.21, 1.22, 1.23, ADR-0013 (Propuesto) | Config validada al leer (archivo + variables de entorno, [ADR-0018](adr/0018-defaults-de-implementacion-fase-1.md) **[PROPUESTA]**); orden de arranque backup → migrar → servir: una migración que falla deja la DB igual al backup y el proceso termina con un mensaje claro, sin empezar a servir; un segundo proceso no consigue el lock de archivo del SPI y sale con un mensaje claro; `SIGTERM` con el perfil de archivo termina con `sleep()` registrado; sin botones configurados se conecta un `ButtonInput` vacío y no arranca ningún proceso de GPIO |
| 1.25 | API: dashboards CRUD, `activate`, catálogo, `preview`, `GET /api/display/state`, `GET /api/data/:instanceId`, `POST /api/commands`, `GET /api/providers`, SSE; `Host`/`Origin`, sólo JSON, límites (Fastify **[PROPUESTA]**, [ADR-0018](adr/0018-defaults-de-implementacion-fase-1.md)) | 1.24, 1.13, 1.12 | `GET /api/health` (sólo vida; el detalle por área es 2.14) responde OK sólo después de migrar; payload inválido → 400 y nada persistido; un `POST` con `Origin` ajeno o un `Host` no permitido → 403; una mutación que no es `application/json` → 415; un body más grande que el tope → 413; después de un `PUT`, el SSE emite `dashboard.changed` con el id y sin datos; `POST /api/dashboards/:id/preview?profile=hat-e` devuelve el PNG cuantizado sin tocar el coordinador ni el adaptador; `GET /api/data/:instanceId` devuelve el `SlotState` de cada slot; `GET /api/display/state` da el estado y el próximo refresh en hora de pared (o `null` sin reloj sincronizado); `POST /api/commands` con un comando destructivo se rechaza hasta [ADR-0006](adr/0006-autenticacion-y-pairing.md); `GET /api/providers` devuelve manifiestos sin credenciales |
| 1.26 | Provider del sistema + capability `device.info` + widgets `welcome` y `device-status` | 1.6, 1.9, 1.10, 1.23 | `device.info` (hostname, IPs, URL de administración, versión, estado de red y reloj) se llena sin red externa; los dos widgets, con los ejemplos `full` y `minimal`, se dibujan sin glifos faltantes y sólo con colores del tema; con reloj no sincronizado muestran "hora no sincronizada"; `device.showStatus` activa un dashboard del sistema temporal y vuelve al anterior en el siguiente pedido de refresh o a los 10 min, lo que pase primero **[PROPUESTA]** ([ADR-0018](adr/0018-defaults-de-implementacion-fase-1.md)). La capability nueva pasa por revisión del mantenedor |
| 1.27 | Dashboard de bienvenida en el primer arranque | 1.26, 1.24 | Con la DB vacía, el servidor crea un dashboard de bienvenida y el PNG muestra la URL de administración; un segundo arranque no lo duplica |

### 1C — Editor

| # | Card | Bloqueada por | Criterio de aceptación |
|---|---|---|---|
| 1.28 | Shell del editor: Vite, rutas, cliente de API + SSE, servido por el servidor, CSP en dev y prod | 1.25 | En build de producción el servidor sirve el editor en `/`; la CSP bloquea un script inline (Playwright ve la violación); después de reiniciar el servidor, el SSE se reconecta y el editor vuelve a pedir lo que cambió; un error de la API se muestra al usuario |
| 1.29 | Lista de dashboards + canvas 800×480 con widgets en DOM (reset CSS de Satori, fuentes de `packages/fonts`), arrastre con dnd-kit **[PROPUESTA]** ([ADR-0018](adr/0018-defaults-de-implementacion-fase-1.md)) | 1.28, 1.11, 1.7 | E2E (Playwright): crear dashboard, agregar `price`, moverlo, redimensionarlo, cambiar su capa, guardar, recargar y verlo igual |
| 1.30 | Formularios desde schemas (`z.toJSONSchema(s, { target: 'draft-07', io: 'input' })` + `@rjsf/core` + `@rjsf/validator-ajv8`) y edición de la consulta de cada slot | 1.29 | Cambiar `changeWindow` en el formulario cambia el widget en el canvas y se persiste; cambiar la `currency` de la consulta de un slot se persiste y el slot pide el dato nuevo; un valor inválido muestra el error y no se guarda |
| 1.31 | Elegir provider por slot (desde `@magicdashboard/providers/manifest`) | 1.30, 1.9 | El selector sólo ofrece providers cuyo manifiesto provee la capability del slot, y siempre ofrece `mock:<capability>`; el bundle del editor no incluye el runtime de providers |
| 1.32 | Preview del servidor | 1.25, 1.29, 1.7 | El editor muestra el PNG del servidor; con `?profile=hat-e`, la preview cuantizada usa el `toPalette` HAT E de Fase 1 con la paleta nominal; pedir una preview no cambia el estado del coordinador ni consume cooldown |
| 1.33 | Estados de datos (con `GET /api/data/:instanceId`) | 1.25, 1.29 | Un slot `stale`, `error`, `loading` o `unbound` se ve distinto en el canvas y el editor dice por qué (código de `lastError`); al llegar `snapshot.updated` por SSE, el estado se actualiza sin recargar |
| 1.34 | Dashboard siguiente/anterior y refresh desde el editor (reemplaza a los botones en el MVP) | 1.25, 1.28 | E2E: "siguiente" en el último dashboard activa el primero y el perfil de archivo recibe su frame; con reloj falso, "refrescar" durante el cooldown muestra la hora del refresh programado y no presenta antes de 180 s |

### 1D — Listo para contribuidores (antes de invitar PRs externos)

| # | Card | Bloqueada por | Criterio de aceptación |
|---|---|---|---|
| 1.35 | `packages/plugin-testing` + golden images en contenedor de CI | 1.10, 1.9, 1.13 | El kit detecta un widget que rompe con el ejemplo mínimo, un glifo faltante y un color fuera del tema (con los chequeos de 1.10); el kit de providers detecta un host fuera de `hosts` y un 401/429/timeout mal normalizado; `pnpm golden:update` regenera en el contenedor; CI sube el diff visual |
| 1.36 | Generadores `turbo gen widget\|provider\|capability`, `pnpm preview`, `pnpm record` con redacción | 1.35 | El widget generado compila, pasa el kit y queda en el registro en orden alfabético sin pasos manuales; lo mismo para provider y capability; una grabación con un token de prueba sale redactada |
| 1.37 | `docs/plugins.md`, `CONTRIBUTING.md`, plantilla de PR, CODEOWNERS, licencias de assets, `docs/security/threat-model.md` | 1.36 | Una persona que no escribió el SDK crea un widget nuevo siguiendo sólo la guía y abre un PR que pasa CI |
| 1.38 | E2E offline en CI: editor → servidor → coordinador → perfil de archivo | 1.24, 1.29, 1.22, 1.13 | Sin red: editar un dashboard en el navegador lo persiste, el coordinador renderiza respetando el cooldown (reloj falso) y el perfil de archivo recibe un frame igual al golden |
| 1.39 | Artefacto armv7 mínimo (QEMU) | 1.2, 1.25, 0.7 | CI construye en el contenedor QEMU `arm32v7` Trixie un artefacto con el servidor y sus módulos nativos; el artefacto arranca en el contenedor y en la Pi y `GET /api/health` responde |
| 1.40 | **Benchmark en la Pi 2** con Node 22 | 1.39, 0.1, ADR-0003 (Propuesto) | Compara `@resvg/resvg-js`, `@resvg/resvg-wasm` y `sharp`: tiempo por tile y por frame en frío, pico de RAM y latencia de la API durante el render, registrados. Con los umbrales de ADR-0003 (< 10 s por frame y sin swap, **[PROPUESTA]**) elige el rasterizador y si el render va en otro proceso. Cierra [ADR-0003](adr/0003-motor-y-proceso-de-render.md) |
| 1.41 | Instalación con rollback + unit systemd mínima | 1.39, 1.14, ADR-0013 (Propuesto) | Instalar una versión con una migración que falla deja la Pi en la versión anterior con la DB restaurada ([ADR-0013](adr/0013-release-y-actualizaciones.md)); el servicio arranca solo después de reiniciar la Pi con un usuario sin privilegios |

**Listo cuando:** el E2E de 1.38 corre offline en CI; desde el editor se cambia de dashboard y se pide un refresh (1.34) — **no hacen falta botones**; la card 1.37 se verificó con una persona externa; ADR-0003 está cerrado (1.40).

## Fase 2 — MVP en Pi 2 con LCD

Cada card indica su bloqueo. Las que no tienen bloqueo pueden empezar apenas termina la Fase 1.

| # | Card | Bloqueada por | Criterio de aceptación |
|---|---|---|---|
| 2.1 | `DisplayProfile` LCD por `/dev/fb0` | Modelo de LCD (0.3), 1.24 | El dashboard activo aparece en el LCD sin X ni Chromium |
| 2.2 | systemd completo: `Restart`, `WatchdogSec`, `MemoryMax`, apagado ordenado; journald con tope | 1.41 | Matar el proceso lo reinicia; un servidor que deja de hacer ping al watchdog se reinicia; un `SIGTERM` durante un refresh deja el panel en sleep |
| 2.3 | Espera de sincronización de hora (`TimeSync` real) | 1.21, 1.24 | Hasta `time.synced` no hay polling ni cálculo de antigüedades y el frame muestra "hora no sincronizada"; después de sincronizar, el scheduler empieza a pedir |
| 2.4 | Monitor de red (`NetworkStatus` real, `network.changed`) | 1.21 | Sin red el scheduler pausa; al volver pide lo vencido con jitter |
| 2.5 | Auth de administración | ADR-0006 | Según el ADR |
| 2.6 | Vault + API y UI de conexiones (sólo metadatos al leer), `connection.delete` con confirmación | ADR-0006, 2.5 | El secreto no aparece en la DB en claro, en respuestas, en logs ni en eventos; una API key inválida muestra el error en el editor (escenario 4) |
| 2.7 | Cuota y reintentos completos en el SDK (`cockatiel`) | 1.17 | Con un manifiesto de prueba (fixture) con cuota mensual chica, el contador nunca supera la cuota y sobrevive a un reinicio; un 429 respeta `Retry-After` |
| 2.8 | Provider CoinGecko `market.quote` sin API key **[PROPUESTA]** ([ADR-0018](adr/0018-defaults-de-implementacion-fase-1.md)) + logos por la caché de imágenes (licencia y atribución revisadas) | 2.7, 1.20 | Pasa el kit de providers con respuestas grabadas; los logos sólo se descargan de los `hosts` del manifiesto. Usar una key queda para cuando exista el vault (2.6) |
| 2.9 | Capability `weather.current`, provider de clima y widget de clima | ADR nuevo para elegir proveedor (RFP §18.9), 2.7 | Pasan los kits |
| 2.10 | Helper privilegiado con comandos fijos | ADR-0007 | El helper sólo acepta su lista fija de comandos; un argumento con metacaracteres de shell se rechaza; el usuario del servicio no puede ejecutar otra cosa; la invocación se loguea sin `psk` |
| 2.11 | Comando `network.wifi.set` con rollback vía helper + UI de Wi-Fi | ADR-0006, ADR-0007, 2.10 | Un SSID inválido restaura la red anterior (escenario 8) |
| 2.12 | IP/hostname visible y mDNS | ADR-0007 | Desde otra máquina de la LAN se llega al editor con la URL mostrada en pantalla |
| 2.13 | Export/import de dashboards sin secretos | RFP §18.15 | El archivo exportado no contiene secretos; al importar en otro dispositivo pide reasignar conexiones (escenario 9) |
| 2.14 | Health por área y métricas (RFP §14) | 1.25 | `/api/health` muestra estado separado de servidor, red, providers y display, y la última actualización de cada slot; las métricas de render, refresh y fallas SPI/BUSY se ven en el editor |
| 2.15 | Docs de instalación | 1.41 | Siguiendo sólo la doc, se instala un dispositivo desde una SD vacía y se llega al editor |
| 2.16 | Docs de cableado y recuperación sin pantalla | ADR-0007, ADR-0008 | Cada procedimiento de recuperación tiene un camino con botones y otro sin botones; siguiendo sólo la doc se recupera un dispositivo |
| 2.17 | Pruebas de arranque sin red y fallas de red | 1.19, 1.20, 2.4 | Escenario 3: sin internet queda el último frame con estado stale; un arranque sin red muestra el último dashboard con snapshots e imágenes cacheados |
| 2.18 | **Opcional**, fuera del camino crítico y de la salida del MVP: botones — función pura de debounce/pulsación + `ButtonInput` mock + asignación configurable | ADR-0008 (semántica de reset); emitir `device.reboot` necesita ADR-0006 | Una pulsación de 30 ms se ignora (debounce 50 ms **[PROPUESTA]**); una de 3 s **[PROPUESTA]** en B4 emite `device.reboot` con `confirmed: true`; un pin reservado se rechaza al guardar; sin botones configurados nada cambia |

**Listo cuando:** se cumplen los criterios de salida del MVP del [RFP §15.3](rfp.md#153-criterios-de-salida-del-mvp-propuesta), salvo el adaptador Waveshare. "Cambiar de dashboard" se cumple desde el editor o la API (1.34); con botones sólo si están instalados. La card 2.18 no es requisito.

## Fase 3 — E-paper real

El `toPalette` HAT E ya está hecho en Fase 1 (1.7), y el refresh de mantenimiento cada 24 h en el coordinador (1.22).

| # | Card | Bloqueada por | Criterio de aceptación |
|---|---|---|---|
| 3.1 | `encode` HAT E | 0.6 | El fixture de índices de la card 0.6 produce exactamente los bytes del driver |
| 3.2 | Adaptador SPI (`spi-device`, o el fallback de 0.8) y GPIO: init, envío en chunks, BUSY con timeout, sleep, corte de PWR, re-init dentro de `present()` | 0.8, 3.1, ADR-0009 (Propuesto) | Un BUSY que nunca baja corta por timeout, `present()` falla y el panel queda en sleep (o sin PWR si `sleep()` falla); el tiempo real de refresh queda registrado |
| 3.3 | Checklist manual de hardware por release | 3.2 | Escenarios 6, 7 y 10 verificados en el panel, respetando 180 s |

## Fase 4 — Botones e integraciones

- **Si hay botones:** adaptador de botones con `gpiomon` (libgpiod v2) como proceso hijo con argumentos fijos, según ADR-0008 (0.9 y 2.18). Escenario 5.
- Estrategia `oauth2` del SDK sobre `oauth4webapi`, con refresh de a uno por conexión.
- GitHub (device flow o token personal), capability y widget de notificaciones.
- Gmail **sólo** después de resolver [ADR-0014](adr/0014-oauth-google-gmail.md).
- Auditoría persistida de comandos (`AuditEvent`) con poda.

## Fase 5 — Portabilidad

- Elegir placa ARMv8 (Pi Zero 2 W u otra) antes del EOL de Node 22 ([ADR-0010](adr/0010-plataforma-os-y-node.md)); artefacto arm64; medir. No afirmar compatibilidad sin test (RFP §19.14).

## Postergado (después del MVP)

Circuit breaker y caché del SDK, `fetchBatch`, caché de tiles (salvo que la pida el benchmark), presets de widgets, playground en DOM más allá de lo básico, actualización desde el editor, aislamiento de providers en otro proceso, implementación del refresh parcial (el contrato ya lo permite, [ADR-0017](adr/0017-preparar-refresh-parcial.md)).

## Qué lleva cada PR

Según el RFP §19.15: alcance, contrato modificado, tests, riesgo de hardware y criterios de aceptación. Un PR de widget o provider incluye además capturas de `pnpm preview` y la licencia de sus assets.
