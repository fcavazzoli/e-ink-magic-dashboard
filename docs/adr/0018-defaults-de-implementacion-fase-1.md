# ADR-0018 — Defaults de implementación de Fase 1

- **Estado:** Propuesto
- **Fecha:** 2026-12-04
- **Relacionado:** [plan](../plan.md); AGENTS.md reglas 2, 3 y 11; [ADR-0003](0003-motor-y-proceso-de-render.md), [ADR-0011](0011-widgets-y-providers-como-plugins.md)

## Contexto

Las cards de Fase 1 necesitan elegir librerías y comportamientos chicos que ningún ADR decide. AGENTS.md (regla 2) pide que cada default reversible quede en un ADR *Propuesto* y no sólo en el plan. Este ADR los junta en un lugar; tano puede cambiar cualquiera sin rehacer la card que lo usa.

## Decisión

Todos **[PROPUESTA]**:

| Tema | Default | Card | Por qué | Alternativa si no sirve |
|---|---|---|---|---|
| Servidor HTTP | Fastify, con schemas Zod en las rutas | 1.25 | Validación y límites de tamaño integrados, liviano, JS puro | `node:http` + router mínimo |
| Logger | pino, con `redact` para credenciales | 1.16 | Logs estructurados, rápido, JS puro, redacción por ruta | Logger propio sobre `console` |
| Configuración del servidor | Archivo JSON (`/etc/magicdashboard/config.json`) + variables de entorno que lo pisan, validado con Zod al arrancar | 1.24 | Editable sin rebuild; un error de config falla al arrancar, no después | Sólo variables de entorno |
| Router del editor | React Router (modo SPA) | 1.28 | Estándar, sin servidor de render | TanStack Router |
| Arrastrar y redimensionar | dnd-kit | 1.29 | Accesible (teclado), mantenido | `react-rnd` |
| Ids de los providers mock | La variante va en el id: `mock:<capabilityId>` devuelve el ejemplo `full`; `mock:<capabilityId>:minimal`, el `minimal`; `mock:<capabilityId>:error` falla con un 5xx (`upstream`); `mock:<capabilityId>:slow` responde el `full` a los 5 s | 1.9, 1.31, 1.33 | El editor siempre tiene datos, el id no choca con providers reales y una variante se elige como cualquier provider, sin opciones extra en el binding | Una opción `variant` en la consulta del binding |
| Decode y resize de imágenes | El puerto `rasterize` del renderer: un SVG con `<image>` al tamaño destino (resvg lee PNG, JPEG, GIF y WebP) + `fast-png` para codificar | 1.20 | Ninguna dependencia nativa nueva en la Pi 2 (regla 11) | `sharp` (prebuild armv7, verificar en 0.7) |
| Borrar el dashboard activo | Al recibir `dashboard.deleted` del activo, el sistema emite `dashboard.activate` con el siguiente del orden (por un puerto `dispatch` inyectado, así 1.18 no depende de 1.23). Si no queda ninguno, el activo pasa a `null` y el servidor crea y activa el dashboard de bienvenida (1.27) | 1.18, 1.27 | El panel nunca queda sin dashboard y la activación pasa por el mismo comando que la API | La card 1.23 hace la reactivación |
| `device.showStatus` | Muestra el dashboard del sistema y vuelve al anterior en el siguiente pedido de refresh, o a los 10 min, lo que pase primero | 1.26 | Con 180 s de cooldown, volver "a los 60 s" no se vería | Volver sólo con otro comando |
| CoinGecko sin API key | El plan demo sin clave no depende del vault: rompe el ciclo vault ↔ provider | 2.8 | Permite un provider real antes de [ADR-0006](0006-autenticacion-y-pairing.md) | Esperar ADR-0006 |
| Contenedor de build armv7 | Debian trixie armhf (`arm32v7/debian:trixie`) bajo QEMU: no hay imagen oficial de Raspberry Pi OS, y la glibc es la misma que la de Trixie | 0.7, 1.39 | Mismo ABI que la Pi sin depender de una imagen no oficial | Imagen armhf de Raspberry Pi OS armada a mano desde su rootfs |
| Datos de Fase 0 en el repo | `measuredRgb` en `packages/display/src/hat-e/measured.json`; fixture índices → bytes (imagen con colores de la paleta nominal pasada por `getbuffer` del driver Python) en `packages/display/src/hat-e/__fixtures__/` | 0.5, 0.6, 3.1 | Quedan junto al perfil HAT E que los usa | — |
| Licencias de assets | Cada `assets/` y `packages/fonts` tiene un `licenses.json` con el id SPDX y el origen de cada archivo; CI falla si un archivo no tiene entrada | 1.2 | Verificable por máquina | Un `LICENSES.md` por carpeta, revisado a mano |
| Lugar del CLI `pnpm render` | `apps/server/scripts`; corre los mocks con el SDK de providers y nunca crea un adaptador (regla de lint) | 1.13 | Reusa la composición del servidor sin acceso al panel | Paquete `apps/cli` aparte |
| Preview `hat-e` en PNG | Cada índice del `IndexedFrame` se pinta con su `measuredRgb` (igual a `nominalRgb` hasta la card 0.5) | 1.13, 1.32 | Es lo más parecido al panel real | Pintar con `nominalRgb` |
| Indicador de reloj no sincronizado | Lo dibuja `renderWidget` en una esquina de cada tile | 1.8 | El widget no tiene que acordarse de mostrarlo | Un solo indicador global en el frame |
| Timeout y reintentos de providers en Fase 1 | Timeout de 10 s, sin reintentos (los reintentos del SDK llegan en 2.7) | 1.9 | Lo mínimo que no cuelga el scheduler; un pedido fallido se vuelve a hacer en el siguiente intervalo de la clave | Reintentos mínimos desde Fase 1 |
| Límites del `http` del SDK | Timeout 10 s, respuesta de hasta 2 MB, hasta 3 redirects; resolver DNS inyectable (un `lookup` propio que valida la IP con la que se conecta, sin TOCTOU); loopback permitido sólo por una opción de tests | 1.17, 1.36 | Topes chicos para una Pi 2; testeable sin red | Ajustar por provider en el manifiesto |
| Lista permitida del renderer | Elementos: `div`, `span`, `img`, `svg`, `path`, `circle`, `rect`, `line`, `polyline`, `g`, `text`. Atributos: `style`, `width`, `height`, `src` (sólo de `assets`), `d`, `viewBox`, `fill`, `stroke`, `strokeWidth`, `x`, `y`, `cx`, `cy`, `r`, `points` | 1.10 | Lo que usan los widgets previstos, nada más | Ampliar por PR con revisión del mantenedor |
| Chequeo de colores del tema | Se recorren las props `style` (y `fill`/`stroke`) del árbol JSX buscando colores que no son tokens del tema; no se miran píxeles | 1.10, 1.35 | El anti-aliasing y el dithering generan colores intermedios que no son errores | Comparar píxeles con tolerancia |
| Catálogo de providers en `core` | Puerto propio de `core`: `ProviderCatalog { provides(providerId, capabilityId): boolean }`, inyectado; `core` no importa `sdk/provider` ni `sdk/manifest` | 1.12 | Respeta la tabla de dependencias de [architecture §4](../architecture.md#dependencias-permitidas) | — |
| Widget desconocido al guardar | Se conserva sólo si no cambió respecto de la versión guardada; una instancia desconocida nueva o modificada se rechaza | 1.12 | No se pierde un widget quitado, y no se aceptan datos que nadie puede validar | Rechazar todo dashboard con un widget desconocido |
| Hashes | `dataHash` = sha256 del JSON canónico del dato; hash del frame = sha256 de los bytes del frame final ([ADR-0005](0005-coordinador-de-refresh.md)) | 1.19, 1.22b | `node:crypto`, sin dependencias; el JSON canónico ya existe para `snapshotKey` | — |
| Caché de imágenes | Tamaño máximo = mayor `size.max` de los widgets (800×480); tope total 32 MB con LRU; se sirve por `GET /api/assets/:hash` | 1.20, 1.25 | Cabe holgado en la SD y en la RAM de la Pi 2 | Tope configurable |
| Scheduler | Dashboards inactivos: no se piden. Al activar uno, sus claves vencidas se piden enseguida. Margen = `minIntervalMs` del perfil + 30 s. Jitter de 0 a 30 s. Un intervalo estirado por cuota aparece en `schedule.warnings` de `GET /api/display/state` (no es un `DomainEvent`) | 1.21 | Ahorra cuota y red; el editor ve el aviso sin otro canal | Ritmo bajo para inactivos |
| Resultado del despachador | `{ ok: true } \| { ok: false; code: 'unknown' \| 'unconfirmed' \| 'invalid' \| 'failed'; message: string }` | 1.23, 1.25 | La API traduce cada código a un status HTTP sin excepciones | Excepciones tipadas |
| Campos de la configuración | `port`, `bindHost` (`127.0.0.1` en desarrollo), `allowedHosts`, `dataDir`, `profile`, `simulateHatE` | 1.24 | Lo mínimo para arrancar en la PC y en la Pi | — |
| Lock del SPI entre procesos | Pidfile creado con `O_EXCL` en `/run/magicdashboard` (en desarrollo, dentro de `dataDir`); un pidfile de un proceso muerto se reemplaza | 1.24 | JS puro, sin módulo nativo (regla 11) | `flock` por un proceso hijo |
| Interfaz `ButtonInput` | `{ start(onEvent), stop() }`, eventos `{ button, kind: 'short' \| 'long' }`; la función pura de debounce de 2.18 queda detrás del adaptador | 1.24, 2.18 | La raíz de composición no ve flancos crudos | Eventos `press`/`release` crudos ([ADR-0008](0008-botonera-y-reset.md)) |
| Rutas, límites y auth de la API | Rutas de la nota de 1.25 en el [plan](../plan.md); SSE en `/api/events`, que al reconectar manda el estado actual (sólo ids); body de hasta 256 KB; 60 pedidos por minuto por IP; middleware de auth que hoy deja pasar todo, marcado `TODO(ADR-0006)` | 1.25 | Cubre lo que usa el editor en Fase 1 sin adelantar [ADR-0006](0006-autenticacion-y-pairing.md) | — |
| Ids | UUID v4 con `crypto.randomUUID`, generados por el servidor (dashboard al crear; instancia nueva sin `instanceId` al guardar); `GET /api/data/:instanceId` busca en el activo o en `?dashboardId=` | 1.25, 1.29 | Sin dependencias; no chocan entre dashboards | ULID |
| Binding por defecto | Al agregar un widget, cada slot queda ligado a `mock:<capability>` | 1.29, 1.30 | El widget se ve con datos enseguida y la consulta se edita antes de elegir provider | Slot `unbound` hasta elegir |
| Locale y zona horaria | `DeviceSettings.locale` = `es-AR`; `timeZone` = la del sistema ([architecture §5](../architecture.md#otras-reglas)) | 1.18 | Es el idioma y la región de los docs del proyecto | — |
| CSP en desarrollo | `script-src 'self'` más el origen del dev server de Vite; `connect-src` con `ws:` para el HMR. En producción, la CSP estricta de [ADR-0011](0011-widgets-y-providers-como-plugins.md) | 1.28 | Vite no funciona con la CSP de producción | — |
| Validador de rjsf | Un validador propio que llama a `safeParse` del schema Zod, sin `new Function` ([architecture §6](../architecture.md#edición)) | 1.30 | `@rjsf/validator-ajv8` compila con `new Function` y rompe la CSP estricta | ajv en modo standalone, precompilado al construir |
| Grabaciones de providers | JSON lines: una línea por par pedido/respuesta, ya redactado | 1.35, 1.36 | Diffs legibles en los PRs; gitleaks las lee | HAR |
| Golden images | Tolerancia 0,1 % de píxeles distintos; contenedor `node:22-bookworm-slim` fijado por digest | 1.35 | Mismo resultado en CI y en `pnpm golden:update` | Tolerancia por color |
| Dashboard de bienvenida | Muestra la URL de administración como texto hasta [ADR-0007](0007-onboarding-wifi.md) | 1.27 | Funciona sin onboarding ni QR | Código QR |
| Dashboard del benchmark | `docs/examples/benchmark.json`: `price` ×4 + `welcome` | 1.40 | Varios tiles con imagen y texto, como un dashboard real | — |
| Detección de falla al actualizar | `update.sh` mira el código de salida de la migración y espera el health check hasta 60 s | 1.41 | La Pi 2 arranca lento; 60 s cubre el arranque en frío | Más tiempo si el benchmark lo pide |
| Watchdog de systemd | `systemd-notify` por `execFile` con `NotifyAccess=all`, sin módulo nativo | 2.2 | Regla 11: nada nativo nuevo | Módulo `sd-notify` (nativo) |

Los defaults del coordinador (ventana de coalescing de 10 s, 1 intento + 3 reintentos a 180/360/720 s) y el flag de simulación del panel (`simulateHatE`: perfil de archivo con la política de 180 s) están en [ADR-0005](0005-coordinador-de-refresh.md) y [ADR-0012](0012-display-profile.md); los del rasterizador, en [ADR-0003](0003-motor-y-proceso-de-render.md); fuentes, temas y dithering, en [ADR-0016](0016-fuentes-y-temas.md).

## Consecuencias

- Cada card que usa un default lo enlaza acá. Cambiar uno es editar esta tabla y la card, no el diseño. Un valor numérico nuevo que ninguna card ni ADR fija se agrega a esta tabla.
- Toda librería nueva sigue la regla 11: JS puro o verificada en armhf (card 0.7).

## Preguntas abiertas

- Ninguna más allá de que tano acepte o cambie cada fila.
