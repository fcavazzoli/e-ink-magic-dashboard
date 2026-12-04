# Arquitectura

> Fuente de verdad del producto: [`docs/rfp.md`](rfp.md). Este documento baja el RFP a una arquitectura concreta para el repo.
> Por qué se eligió cada patrón: [`docs/design-patterns.md`](design-patterns.md). Decisiones individuales: [`docs/adr/`](adr/README.md).
> Lo que el RFP no confirmó está marcado **[PROPUESTA]** o **[PENDIENTE]** y enlaza a su ADR.
> Las reglas que la implementación DEBE cumplir son los invariantes `INV-001..INV-020` del [RFP §4](rfp.md#4-invariantes-normas-que-la-implementación-debe-respetar).

## 1. Qué está confirmado

| Tema | Decisión | Fuente |
|---|---|---|
| Administración | Sólo desde navegador web en otro equipo; sin app nativa ni touch obligatorio | RFP §1, §20 |
| Backend | Node.js, fuente de verdad de configuración, credenciales, polling y display | RFP §3.1, §20 |
| Editor | React en el navegador; cliente del backend, nunca maneja secretos persistidos | RFP §3.1, §8 |
| Hardware inicial | Raspberry Pi 2 B (1 GB), Wi-Fi USB, LCD 7" existente | RFP §2.1 |
| Pantalla final | Waveshare 7.3" e-Paper HAT (E), 800×480, Spectra 6, SPI, refresh completo de 12–25 s según la fuente (se mide en Fase 0), ≥180 s entre refreshes, sleep tras cada refresh | RFP §2.2, [ADR-0009](adr/0009-formato-e6-hat-e.md) |
| Monorepo | Turborepo para apps y paquetes | Regla del proyecto → [ADR-0001](adr/0001-monorepo-turborepo.md) |
| Node en la Pi 2 | Node 22 LTS (único con binarios ARMv7), salida antes de su EOL 2027-04-30 | tano, 2026-12-04 → [ADR-0010](adr/0010-plataforma-os-y-node.md) |
| Sistema operativo | Raspberry Pi OS Trixie (armhf) | tano, 2026-12-04 → [ADR-0010](adr/0010-plataforma-os-y-node.md) |
| Paquetes compartidos | Tipos en `@magicdashboard/types`; scope npm `@magicdashboard` | tano, 2026-12-04 → [ADR-0015](adr/0015-paquete-types-y-dependencias.md) |
| Botones físicos | Opcionales: todo lo que hace un botón se puede hacer desde el editor o la API | tano, 2026-12-04 → [ADR-0008](adr/0008-botonera-y-reset.md) |
| Extensibilidad | Widgets y providers como plugins que otros devs agregan por PR, una carpeta cada uno | tano, 2026-12-04 → [ADR-0011](adr/0011-widgets-y-providers-como-plugins.md) |
| Patrones | Los 12 cambios de la revisión de patrones | tano, 2026-12-04 → [design-patterns.md](design-patterns.md) |
| Correcciones | Todas las de la revisión de 10 revisores, con el MVP reordenado | tano, 2026-12-04 → [review-2026-12-04.md](review-2026-12-04.md) |

## 2. Los conceptos

| Concepto | Qué es | Patrón |
|---|---|---|
| **Capability** | Contrato de datos con nombre (`market.quote`): schema de consulta y schema de datos. Lo único que comparten widgets y providers. | Bridge |
| **Provider** | Traduce una API externa a una o más capabilities. Recibe credenciales y un cliente `http` restringido. | Adapter |
| **Widget** | Función pura `({ data, config, size, theme, assets, ctx }) → JSX`. Sin red, sin secretos, sin estado, sin `Date`. | — |
| **Dashboard** | Documento versionado con widgets posicionados en un canvas 800×480 y, por cada slot de datos, qué provider lo llena. | — |
| **DisplayProfile** | Familia compatible para una pantalla: adaptador, pipeline de color, política de refresh y tema. | Abstract Factory |
| **Comando** | Acción del dispositivo (`dashboard.next`, `display.refresh`, `device.reboot`…) que emite un botón (si hay), la API o el sistema. | Command |
| **Evento** | Hecho que ocurrió (`snapshot.updated`, `dashboard.changed`…), publicado en el bus del servidor. | Observer |

## 3. Vista de componentes

```mermaid
flowchart LR
  subgraph Browser["Navegador (otro equipo en la LAN)"]
    Editor[apps/editor<br/>React + widgets en DOM]
  end

  subgraph Pi["Raspberry Pi — apps/server (un proceso Node)"]
    API[API HTTP]
    Repo[(SQLite)]
    Vault[Vault de secretos]
    Sched[Scheduler por demanda]
    subgraph SDK["Runtime de providers (SDK)"]
      Layers[Reintentos, timeout<br/>y cuota]
      Http[http con allowlist]
      Auth[Auth: apiKey, bearer, oauth2]
    end
    Snap[(Snapshots compartidos<br/>+ caché de imágenes)]
    Bus{{Bus de eventos}}
    Cmd[Despachador de comandos]
    Coord[Coordinador de refresh<br/>tabla de estados]
    Render[Render por tile]
    Profile[DisplayProfile activo]
    Helper[Helper privilegiado<br/>Wi-Fi / reboot]
  end

  Editor <-->|HTTP + SSE, sin secretos| API
  API --> Repo
  API --> Vault
  API -->|comandos| Cmd
  Buttons[Botones GPIO<br/>opcionales] -->|comandos| Cmd
  Sched --> Layers --> Http --> Ext[APIs externas]
  Auth --> Http
  Vault --> Auth
  Layers --> Snap
  Snap -->|snapshot.updated| Bus
  Cmd -->|refresh.requested,<br/>dashboard.activated| Bus
  API -->|dashboard.changed| Bus
  Bus --> Coord
  Bus -->|SSE: tipos e ids| API
  Coord --> Render --> Profile --> Out{{Archivo PNG / LCD / HAT E}}
  Sys[Provider del sistema<br/>device.info] --> Snap
  Cmd -->|Reboot, Wi-Fi| Helper
```

Puntos clave:

- **Un solo proceso Node 22** al empezar. Si el benchmark en Pi 2 muestra que el render bloquea la API, el render pasa a un worker sin cambiar contratos ([ADR-0003](adr/0003-motor-y-proceso-de-render.md)).
- **Los módulos no se llaman entre sí para avisar cosas: publican eventos.** El scheduler no conoce al coordinador; el editor recibe cambios por SSE suscribiéndose al mismo bus.
- **Ningún disparador externo ejecuta acciones directo: emite un comando.** Botones, API y tareas del sistema comparten la misma lógica, auditoría y confirmación de operaciones destructivas. Los timers internos del coordinador (cooldown, coalescing, mantenimiento) no son disparadores externos: son parte de su máquina de estados ([ADR-0005](adr/0005-coordinador-de-refresh.md)).
- **Los botones son opcionales.** Sin botones configurados, la raíz de composición usa un `ButtonInput` que no hace nada ([ADR-0008](adr/0008-botonera-y-reset.md)).
- **Sólo el coordinador tiene el adaptador del display** (INV-007, INV-015). Las partes puras del `DisplayProfile` (paleta, `toPalette`, tema, política) las puede leer cualquiera: el editor y la preview las usan sin tocar la pantalla. El coordinador decide *cuándo*; *qué* dibujar lo resuelve el renderer y *cómo* presentarlo, el perfil ([ADR-0012](adr/0012-display-profile.md)).
- **El navegador no controla Linux** (RFP §3.3). Wi-Fi y reboot pasan por un helper con comandos fijos.

## 4. Estructura del repo

```text
apps/
  server/            # API, persistencia, vault, scheduler, bus, comandos, coordinador, caché de imágenes, raíz de composición
  editor/            # React (Vite): dashboards, canvas, formularios desde schemas (playground de plugins postergado)
packages/
  types/             # @magicdashboard/types: tipos puros y schemas chicos que usan todos (ADR-0015)
  fonts/             # Fuentes OFL subset y su metadata; sin código de runtime, sirve en el navegador (ADR-0016)
  capabilities/      # Contratos: market.quote, device.info, weather.current, ...
  sdk/               # Para autores de plugins. Entradas: sdk/widget, sdk/provider, sdk/manifest (sin runtime)
  plugin-testing/    # Kit de tests de widgets y providers, golden images (depende de sdk, renderer y display)
  widgets/           # src/<id>/ una carpeta por widget; src/index.ts es el registro
  providers/         # src/<id>/ una carpeta por provider; exports "." (runtime, servidor) y "./manifest" (navegador)
  core/              # Validación de dashboards, despachador de comandos, coordinador (función pura), puertos internos
  renderer/          # JSX → tile (Satori + rasterizador, ADR-0003), composición del frame
  display/           # "." puro: perfiles, paletas, toPalette, temas, diffBounds. "./adapters": archivo, fb0, SPI, gpio (sólo servidor)
turbo/generators/    # turbo gen widget | provider | capability
infra/
  systemd/           # Units de servicio
  scripts/           # Instalación, actualización (ADR-0013), diagnóstico, demos de hardware
docs/
```

Scope npm: `@magicdashboard` (tano, 2026-12-04). Detalle y alternativas: [ADR-0011](adr/0011-widgets-y-providers-como-plugins.md) y [ADR-0015](adr/0015-paquete-types-y-dependencias.md). Reemplaza a [ADR-0002](adr/0002-estructura-de-paquetes.md).

### Dependencias permitidas

Fuente: [ADR-0015](adr/0015-paquete-types-y-dependencias.md). El grafo no tiene ciclos.

| Paquete / carpeta | Puede depender de |
|---|---|
| `types` | `zod` |
| `fonts` | nada (archivos y metadata) |
| `capabilities` | `zod`, `types` |
| `sdk` | `zod`, `types`, `capabilities`. Las tres entradas re-exportan `z`. |
| `widgets/src/<id>/` | `sdk/widget` (re-exporta `z`), `capabilities`, `types`, archivos propios. **Nunca** otros widgets, Node APIs, red, `Date` ni `dangerouslySetInnerHTML`. |
| `providers/src/<id>/manifest.ts` | `sdk/manifest`, `capabilities`, `types`. **Nunca** código de red. |
| `providers/src/<id>/` (runtime) | `sdk/provider`, `sdk/manifest`, `capabilities`, `types`, archivos propios. **Nunca** `fetch` global: sólo el `http` que recibe. |
| `core` | `types`, `capabilities`, `sdk/widget` (sólo el tipo `WidgetRegistry`) |
| `renderer` | `types`, `fonts`, `sdk/widget` |
| `display` (`.`) | `types` |
| `display/adapters` | `types`, `display` |
| `plugin-testing` | `types`, `capabilities`, `sdk`, `renderer`, `display` (`.`), `fonts` |
| `*.test.ts` dentro de `widgets/src/<id>/` y `providers/src/<id>/` | lo mismo que su carpeta + `plugin-testing` (dependencia de desarrollo) |
| `server` | todos los `packages/*` salvo `plugin-testing` |
| `editor` | `types`, `capabilities`, `sdk/widget`, `fonts`, `widgets`, `providers/manifest` (nunca el runtime de providers), `display` (`.`, sólo la entrada pura) |

`core` arma los `SlotState` de cada widget (`snapshotKey` + `toSlotState`) y se los pasa al renderer, que no conoce snapshots ni capabilities. Los registros (`WidgetRegistry`, lista de providers) no se importan desde `core` ni `renderer`: los arma la raíz de composición del servidor (o el editor) y los **inyecta**.

Las reglas de "nunca" se hacen cumplir con ESLint (`eslint-plugin-boundaries`, `no-restricted-imports` para `fs`/`node:*`/librerías de red, `no-restricted-globals` para `fetch`/`process`/`Date`). Es una ayuda para la revisión, **no una frontera de seguridad**: ver §7.

## 5. Contratos centrales

Fuente única de los tipos compartidos: `packages/types` ([ADR-0015](adr/0015-paquete-types-y-dependencias.md)). El contrato de plugins (`defineCapability`, `defineWidget`, `slot`, `defineProvider`) está en [ADR-0011](adr/0011-widgets-y-providers-como-plugins.md); el de pantallas (`DisplayProfile`, `DisplayAdapter`, `diffBounds`) en [ADR-0012](adr/0012-display-profile.md); la máquina de estados del coordinador en [ADR-0005](adr/0005-coordinador-de-refresh.md).

Este bloque compila con `tsc --strict --exactOptionalPropertyTypes` y Zod 4 (verificado 2026-12-04). Si se cambia, se vuelve a compilar.

```ts
// packages/types — @magicdashboard/types (sólo depende de zod)
import { z } from 'zod';

type Brand<T, B extends string> = T & { readonly __brand: B };
export type DashboardId = Brand<string, 'DashboardId'>;
export type WidgetInstanceId = Brand<string, 'WidgetInstanceId'>;
export type ConnectionId = Brand<string, 'ConnectionId'>;
export type ProviderId = Brand<string, 'ProviderId'>;
export type CapabilityId = Brand<string, 'CapabilityId'>;
export type SnapshotKey = Brand<string, 'SnapshotKey'>; // la arma capabilities.snapshotKey()
export type FontId = Brand<string, 'FontId'>;

// Geometría y frames
export type Rgb = readonly [r: number, g: number, b: number];
export type Rect = { x: number; y: number; w: number; h: number };
export type PaletteEntry = { index: number; nominalRgb: Rgb; measuredRgb: Rgb };
export type Frame = { kind: 'rgb'; width: 800; height: 480; pixels: Uint8Array }; // rgb888, 3 bytes por píxel
export type IndexedFrame = {
  kind: 'indexed'; width: 800; height: 480;
  indices: Uint8Array;                    // un índice de paleta por píxel
  palette: readonly PaletteEntry[];
};
export type Tile = Rect & { zIndex: number; instanceId: WidgetInstanceId; rgba: Uint8Array };

// Tema: tokens semánticos; cada DisplayProfile los mapea a sus colores
export const themeTokens = ['fg', 'bg', 'muted', 'positive', 'negative', 'accent', 'warning'] as const;
export type ThemeToken = (typeof themeTokens)[number];
export type Theme = {
  colors: Record<ThemeToken, `#${string}`>;
  fonts: { body: FontId; display: FontId };
};

// Contexto de render: la única fuente de tiempo de un widget
export type Ctx = {
  now: Date | null;   // redondeado al minuto; null = reloj no sincronizado (no se calculan antigüedades)
  locale: string;     // BCP 47, p. ej. 'es-AR'
  timeZone: string;   // IANA, p. ej. 'America/Argentina/Buenos_Aires'
};

// Imágenes que traen los datos de una capability
export const imageRefSchema = z.object({
  url: z.url({ protocol: /^https$/ }),
  w: z.number().int().positive().optional(),
  h: z.number().int().positive().optional(),
});
export type ImageRef = z.infer<typeof imageRefSchema>;

// Estado de un slot tal como lo recibe el widget
export type SlotErrorCode = 'auth' | 'rate_limited' | 'timeout' | 'network' | 'schema' | 'upstream' | 'unknown';
export type SlotError = { code: SlotErrorCode; message: string };
export type SlotState<T> =
  | { status: 'unbound' }                                                        // sin provider asignado
  | { status: 'loading' }                                                        // nunca se obtuvo
  | { status: 'ok'; value: T; observedAt: string }                               // ISO, hora de pared
  | { status: 'stale'; value: T; observedAt: string; lastError?: SlotError }     // vencido o último pedido falló
  | { status: 'error'; error: SlotError };                                       // falló y no hay valor previo

// Snapshot persistido (uno por SnapshotKey, compartido entre widgets)
export type Snapshot = {
  key: SnapshotKey;
  providerId: ProviderId;     // también decide qué hosts puede usar la caché de imágenes
  capabilityId: CapabilityId;
  value: {
    data: unknown;            // validado contra el schema de la capability al leer
    dataHash: string;
    observedAt: string;       // ISO: cuándo dice el proveedor que es el dato
    fetchedAt: string;        // ISO: último pedido exitoso, aunque el dato no cambie
  } | null;                   // null = nunca hubo un pedido exitoso
  lastAttemptAt: string | null; // ISO del último pedido, exitoso o no
  lastError: SlotError | null;  // error del último pedido; null si salió bien
  seq: number;                // una respuesta tardía nunca pisa una más nueva
};
// value null + lastError null → loading; value null + lastError → error; value + lastError → stale

// Modelo de dashboard (schemaVersion 1). core agrega las validaciones que necesitan el registro de widgets.
const id = <B extends string>() => z.string().min(1).max(64) as unknown as z.ZodType<Brand<string, B>>;
export const bindingSchema = z.object({
  providerId: id<'ProviderId'>(),
  connectionId: id<'ConnectionId'>().optional(),
  query: z.record(z.string(), z.unknown()),
});
export type Binding = z.infer<typeof bindingSchema>;

export const widgetInstanceSchema = z.object({
  instanceId: id<'WidgetInstanceId'>(),
  widgetType: z.string().min(1),           // id del plugin, p. ej. 'price'
  widgetVersion: z.number().int().positive(),
  layout: z.object({
    x: z.number().int().min(0), y: z.number().int().min(0),
    w: z.number().int().positive(), h: z.number().int().positive(),
    zIndex: z.number().int().min(0).max(999),
  }),
  config: z.record(z.string(), z.unknown()),
  bindings: z.record(z.string(), z.union([bindingSchema, z.array(bindingSchema), z.null()])), // null = unbound
});
export type WidgetInstance = z.infer<typeof widgetInstanceSchema>;

export const dashboardSchema = z.object({
  schemaVersion: z.literal(1),
  id: id<'DashboardId'>(),
  name: z.string().min(1).max(80),
  canvas: z.object({ width: z.literal(800), height: z.literal(480), background: z.enum(themeTokens) }),
  widgets: z.array(widgetInstanceSchema).max(50),
  updatedAt: z.string(), // ISO; lo pone el servidor con Clock.wallNow()
});
export type Dashboard = z.infer<typeof dashboardSchema>;

// Tiempo
export interface Clock {
  monotonicNow(): number;        // ms desde el arranque del SISTEMA (CLOCK_MONOTONIC, base de /proc/uptime); nunca salta
  wallNow(): Date;               // observedAt, badges, ctx.now
  isWallTimeSynced(): boolean;
  bootId(): string;              // /proc/sys/kernel/random/boot_id
}

// Pantalla: tipos que comparten core (coordinador) y display (perfiles y adaptadores)
export type DisplayCapabilities =
  | { partial: false }
  | { partial: { alignX: number; alignW: number; maxWindows: 1 } }; // futuro (ADR-0017)
export type RefreshPolicy = {
  minIntervalMs: number;          // entre refreshes completos
  maintenanceEveryMs?: number;    // refresh forzado si pasa este tiempo sin refresh
  maxPartialsBeforeFull: number;  // 0 = sólo refresh completo
  minPartialIntervalMs?: number;  // futuro
};
export type PresentRequest = { mode: 'full'; bytes: Uint8Array };
// futuro, aditivo: | { mode: 'partial'; region: Rect; bytes: Uint8Array }

// Comandos (los emiten botones, API y el sistema; cada uno tiene un solo handler)
export type Command =
  | { type: 'dashboard.next' } | { type: 'dashboard.prev' }
  | { type: 'dashboard.activate'; id: DashboardId }
  | { type: 'display.refresh' }
  | { type: 'device.showStatus' }
  | { type: 'device.reboot'; confirmed: boolean }
  | { type: 'connection.delete'; id: ConnectionId; confirmed: boolean }
  | { type: 'network.wifi.set'; ssid: string; psk: string; confirmed: boolean };
export type RedactedCommand =
  | Exclude<Command, { type: 'network.wifi.set' }>
  | { type: 'network.wifi.set'; ssid: string; confirmed: boolean };     // sin psk
export type CommandSource = 'button' | 'api' | 'system';

// Eventos de dominio (bus del servidor)
export type DomainEvent =
  | { type: 'snapshot.updated'; key: SnapshotKey }   // cambió el hash del dato o volvió de stale a fresco
  | { type: 'snapshot.stale'; key: SnapshotKey }
  | { type: 'dashboard.changed'; id: DashboardId }
  | { type: 'dashboard.deleted'; id: DashboardId }
  | { type: 'dashboard.activated'; id: DashboardId }
  | { type: 'connection.changed'; id: ConnectionId; change: 'created' | 'updated' | 'deleted' }
  | { type: 'command.issued'; command: RedactedCommand; source: CommandSource }
  | { type: 'refresh.requested'; force: boolean }     // lo publica el handler de display.refresh
  | { type: 'refresh.scheduled'; at: string | null }  // ISO de pared; null si el reloj no está sincronizado
  | { type: 'refresh.completed'; frameHash: string }
  | { type: 'refresh.failed'; reason: string }
  | { type: 'network.changed'; online: boolean }
  | { type: 'time.synced' };
```

### Reglas de `SlotState`

- Un slot es **obligatorio** salvo que se declare `slot(cap, { optional: true })`. Si un slot obligatorio está en `unbound`, `loading` o `error`, el SDK dibuja el tile estándar correspondiente **sin llamar a `render`**; el widget sólo recibe `ok` y `stale` en sus slots obligatorios.
- `error` significa **sin valor**. Si un pedido falla y hay un valor anterior, el slot queda `stale` con `lastError`: el widget sigue mostrando el dato con su indicador de antigüedad.
- `stale` se calcula **al renderizar**, por slot: `ctx.now − fetchedAt > freshness.maxAgeMs` del widget. Dos widgets con la misma clave y distinto `maxAgeMs` pueden ver el mismo snapshot uno `ok` y otro `stale`.
- Para no cambiar el frame en cada refresh, `stale` se muestra con un indicador fijo o una hora absoluta, nunca "hace N min" ([ADR-0011](adr/0011-widgets-y-providers-como-plugins.md)).

### Reloj no sincronizado

La única fuente es el puerto `TimeSync` (card de sincronización de hora); `Clock.isWallTimeSynced()` lo consulta. En la PC, antes de esa card, el `TimeSync` de desarrollo dice siempre "sincronizado".

La Pi 2 no tiene RTC. Hasta `time.synced`:

- `ctx.now` es `null`: los widgets no muestran horas ni antigüedades y el SDK agrega un indicador fijo "hora no sincronizada".
- Ningún slot pasa a `stale` por tiempo (no se puede medir); los que tienen valor se muestran `ok` con el indicador global.
- No hay polling ni OAuth. El render y el refresh sí funcionan: así un arranque sin red muestra el último dashboard (INV-006, INV-012).

### Otras reglas

- `confirmed` es `boolean` porque llega por HTTP o por un botón: el despachador rechaza `false` en los comandos destructivos (INV-017). Es validación en el borde, no algo que el compilador pueda garantizar.
- `command.issued` lleva el comando **redactado** (sin `psk`).
- `display.refresh` tiene su handler: publica `refresh.requested { force: true }`. El coordinador escucha `refresh.requested`, nunca `command.issued` (que es sólo auditoría).
- Validación sólo en los bordes (HTTP, respuestas de providers, lectura de DB): los tipos se infieren de los schemas Zod y adentro se confía en el compilador.
- El modelo de dashboard de este bloque **reemplaza** al borrador del [RFP §5](rfp.md#5-modelo-de-dominio-propuesta). `core` agrega las validaciones que necesitan el registro de widgets: `widgetType` conocido, tamaño dentro de `size.min`/`size.max`, caja dentro del canvas, bindings que coinciden con los slots.
- El orden de los dashboards para `dashboard.next`/`prev`, el dashboard activo, `locale` y `timeZone` viven en `DeviceSettings`, no en cada `Dashboard`. Por defecto, `locale` `es-AR` y la zona del sistema **[PROPUESTA]**.

## 6. Flujos principales

### Obtener datos (polling por demanda)

1. El scheduler junta los slots de los dashboards y los agrupa por `SnapshotKey = (provider, capability, query normalizada, conexión)`. Dos widgets con el mismo dato comparten snapshot.
2. **Intervalo de cada clave** = `max(minInterval por cuota del provider, min(freshness.maxAgeMs de sus widgets) − margen)`, donde el margen cubre cooldown + refresh + timeout. Si la cuota no permite cumplir la frescura pedida, el editor lo avisa.
3. **Claves del dashboard activo** a ritmo normal; las de dashboards inactivos, a un ritmo bajo (o ninguno, configurable). Al activar un dashboard, sus claves vencidas se piden enseguida, durante el cooldown.
4. **Cuota** por `(provider, conexión)` con token bucket y contador mensual persistido ([ADR-0011](adr/0011-widgets-y-providers-como-plugins.md), Decisión 4).
5. Un solo pedido en vuelo por clave; un número de secuencia evita que una respuesta tardía pise un snapshot más nuevo.
6. El SDK ejecuta el esqueleto: auth → reintentos con timeout → `http` con allowlist → validación contra el schema → mapeo de errores.
7. Cada pedido exitoso actualiza `fetchedAt` (una escritura chica). El dato completo se reescribe **sólo si cambió su hash**. Se publica `snapshot.updated` si cambió el hash **o** si el snapshot vuelve de stale a fresco. Si falla, se conserva el último válido y se guarda `lastError`. Un timer publica `snapshot.stale` cuando la antigüedad supera el menor `maxAgeMs` de los widgets que usan la clave; el estado `stale` de cada slot se calcula al renderizar (§5).
8. Si los datos traen `imageRef`, el servidor descarga la imagen con el `http` del provider que la trajo (sus `hosts`, mismas reglas), la achica al tamaño máximo de tile y la cachea por hash (LRU con tope). Al renderizar, `assets.resolve` devuelve un data URI ya cargado: Satori nunca descarga nada.

**Arranque:** las claves con snapshot todavía fresco no se piden; el resto se reparte con jitter. El primer refresh por datos espera una ventana corta para no gastar el cooldown en datos viejos.

**Reloj:** la Pi 2 no tiene reloj de hardware. Hasta `time.synced` (NTP, `time-sync.target`) rige el modo "reloj no sincronizado" de §5. Cooldown, backoff y mantenimiento usan `monotonicNow()`, que cuenta desde el arranque del sistema (la misma base que `/proc/uptime`). Regla de arranque del coordinador: si el último refresh persistido tiene el mismo boot id, el cooldown sigue desde ahí; si el boot id cambió, el primer refresh espera hasta `monotonicNow() ≥ minIntervalMs` ([ADR-0005](adr/0005-coordinador-de-refresh.md)). Así un reinicio en loop no refresca el panel más de una vez cada 180 s.

**Red:** un monitor publica `network.changed`. Sin red, el scheduler pausa (no gasta reintentos). Al volver, pide las claves vencidas con jitter, dentro de la cuota.

### Refrescar la pantalla

1. El coordinador escucha `snapshot.updated` y `snapshot.stale` **de claves del dashboard activo**, `dashboard.changed` y `dashboard.deleted` (si es el activo), `dashboard.activated` y `refresh.requested`. Los **coalesce** en un solo pedido pendiente.
2. Respeta `refreshPolicy.minIntervalMs` (180 s en HAT E), contado desde el **fin** del último `present()`, y nunca inicia un refresh con otro en curso. Publica `refresh.scheduled` con la hora de pared (ISO) para que el editor muestre "refresh a las HH:MM".
3. **Renderiza en el momento del refresh**, no cuando se pidió, con los snapshots de ese momento.
4. El renderer dibuja **un tile RGBA por widget**, del tamaño de su caja, con `ctx = { now redondeado al minuto o null, locale, timeZone }`. Si un widget tira error, su tile es un tile de error y el resto sigue. Los tiles se componen sobre el color de fondo del dashboard (un token del tema) por `zIndex` (desempate por `instanceId`) en un `Frame` 800×480. La caché de tiles por hash queda **postergada** hasta que el benchmark la pida ([ADR-0003](adr/0003-motor-y-proceso-de-render.md)).
5. `profile.toPalette(frame)` produce el frame final (RGB o índices de paleta). Si su hash (sha256) es igual al del último presentado válido, no refresca (salvo pedido manual o mantenimiento cada 24 h). Hoy siempre se presenta el frame completo; el ejecutor guarda el último frame para que `diffBounds` dé la ventana del refresh parcial futuro ([ADR-0017](adr/0017-preparar-refresh-parcial.md)).
6. `profile.encode(...)` → `adapter.present({ mode: 'full', bytes })` → `adapter.sleep()` en todos los caminos de salida (INV-008). El dithering ocurre una sola vez, sobre el frame compuesto.
7. Estados del coordinador: unión discriminada + `transition(state, ctx, input, nowMono) → { state, ctx, effects }` ([ADR-0005](adr/0005-coordinador-de-refresh.md)).

### Comandos

API, botones (si hay) o tareas del sistema → despachador → valida `confirmed` en destructivos → ejecuta el **handler** del comando → publica `command.issued` (redactado) para auditoría. Por ejemplo, el handler de `dashboard.next` persiste el dashboard activo y publica `dashboard.activated`; el coordinador sólo reacciona a ese evento.

### Edición

Editor → `PUT /api/dashboards/:id` → validación → SQLite (`schemaVersion`) → `dashboard.changed`. El editor dibuja los widgets en el DOM con el mismo JSX (reset CSS de Satori y mismas fuentes de `packages/fonts`); la preview exacta y la cuantizada las genera el servidor (`POST /api/dashboards/:id/preview?profile=hat-e`, que usa sólo la parte pura del perfil y nunca toca la pantalla). Deshacer/rehacer es un historial de documentos inmutables en el editor.

Endpoints que necesita el editor en Fase 1, además del CRUD: `GET /api/display/state` (estado del coordinador y próximo refresh, en hora de pared), `GET /api/data/:instanceId` (`SlotState` de cada slot), `POST /api/commands` (sólo comandos no destructivos hasta [ADR-0006](adr/0006-autenticacion-y-pairing.md)) `GET /api/providers` (manifiestos y mocks) y `GET /api/assets/:hash` (imágenes de la caché y archivos de `assets/` de los widgets, del mismo origen, para la CSP). Los formularios del editor validan con un validador de rjsf que envuelve el schema Zod (`safeParse`), sin `new Function`, para no romper la CSP estricta **[PROPUESTA]**.

### Arranque sin red

El coordinador renderiza el último dashboard activo con los snapshots e imágenes cacheados. Si el reloj tampoco está sincronizado, rige el modo de §5: datos con su valor y un indicador fijo, sin antigüedades (INV-006, INV-012).

### Primer arranque

Sin dashboards, el servidor crea un **dashboard de bienvenida** con la IP o el hostname de administración (escenario RFP §15.2.1).

**Pantallas del sistema:** la bienvenida, "hora no sincronizada" y el estado del dispositivo son **widgets del sistema** (`welcome`, `device-status`) alimentados por la capability `device.info` (hostname, IPs, URL de administración, versión, estado de red y de reloj), que llena un provider interno sin red externa. `device.showStatus` activa un dashboard del sistema temporal y después vuelve al anterior. Mostrar la URL como texto es el default **[PROPUESTA]**; cómo se muestra durante el onboarding Wi-Fi depende de [ADR-0007](adr/0007-onboarding-wifi.md).

## 7. Seguridad

Threat model completo: `docs/security/threat-model.md` (card de Fase 1, antes de exponer la API en la LAN).

- **Secretos** cifrados con AES-256-GCM (`node:crypto`), keyring `{versión → clave}`, AAD con `connectionId`, campo y `keyVersion` ([ADR-0004](adr/0004-persistencia-y-secretos.md)). La clave está en la misma SD: protege una copia de la DB sola, **no** el robo de la SD ni un root comprometido.
- **Providers:** corren en el mismo proceso que el vault. **Un provider mergeado es código confiable**; la allowlist y la auth del SDK protegen contra errores, no contra malicia. Controles: CODEOWNERS, revisión obligatoria de `providers/**`, `capabilities/**` y lockfile, CI sin secretos para forks ([ADR-0011](adr/0011-widgets-y-providers-como-plugins.md)).
- **Widgets en el editor:** lint + lista permitida de elementos/atributos en el renderer + **CSP estricta** + texto externo siempre como texto. Satori no descarga imágenes: `assets` le da data URIs ya cargados por el servidor.
- **`http` de providers:** HTTPS, sólo `hosts` declarados, revalida redirects, bloquea IPs privadas/loopback/link-local tras resolver DNS, topes de tamaño, redacta credenciales.
- **API mientras [ADR-0006](adr/0006-autenticacion-y-pairing.md) está pendiente:** validar `Host` y `Origin`, sólo `application/json` en mutaciones, CORS cerrado, límite de tamaño de request, rate limit; en desarrollo escuchar en localhost. SSE sólo manda tipos e ids de eventos, nunca datos. **El vault, las conexiones y los comandos destructivos no se implementan hasta aceptar ADR-0006.**
- **Logs:** el logger HTTP redacta cuerpos de `/connections` y `/network/wifi`; errores serializados sin secretos; journald con tope de tamaño.
- **Wi-Fi y reboot:** helper privilegiado con comandos fijos ([ADR-0007](adr/0007-onboarding-wifi.md)).
- **Servicio** con usuario sin privilegios; acceso a SPI/GPIO por grupos.
- **Supply chain:** versiones exactas, lockfile congelado, `allowBuilds` de pnpm (los scripts de instalación están bloqueados salvo los listados), Renovate con revisión, actions de CI fijadas por SHA, gitleaks.
- Sin Singletons: la raíz de composición del servidor crea e inyecta las instancias. La exclusión del SPI entre procesos la da un lock de archivo; las líneas GPIO tienen un solo dueño por proceso (libgpiod v2).

## 8. Hardware y operación

- Pines reservados y pines a evitar: lista única en [`docs/hardware/pinout.md`](hardware/pinout.md) (INV-009).
- Pantallas: `DisplayProfile` ([ADR-0012](adr/0012-display-profile.md)); formato E6 ([ADR-0009](adr/0009-formato-e6-hat-e.md)); LCD por `/dev/fb0`.
- Raspberry Pi OS Trixie y Node 22 en la Pi 2 ([ADR-0010](adr/0010-plataforma-os-y-node.md)), con `--max-old-space-size` y `MemoryMax` de systemd acotados; zram en lugar de swap en la SD.
- **Releases y actualizaciones:** artefacto armv7 construido en CI (los módulos nativos se compilan en un contenedor QEMU `arm32v7` con Trixie), instalación con symlink, backup antes de migrar, rollback automático ([ADR-0013](adr/0013-release-y-actualizaciones.md)).
- **SD:** SQLite en WAL con `synchronous=NORMAL`; escrituras atómicas con `fsync` de archivo y directorio; snapshot sólo si cambió; poda periódica de `RefreshHistory` y `AuditEvent`; caché de imágenes con LRU; journald con tope.
- **systemd:** `Restart=on-failure`, `WatchdogSec` (el servidor hace ping), apagado ordenado que duerme el panel.
- **Observabilidad (RFP §14):** `/api/health` con estado separado de servidor, red, providers y display; métricas de render, refresh, fallas SPI/BUSY, RAM/CPU, última actualización por slot y errores de auth; logs con id de job y de render.

## 9. Testing

Se testea comportamiento observable, no cobertura (regla del proyecto).

- **Kit de widgets** (`packages/plugin-testing`): ejemplos completo y mínimo de cada capability, estados stale/error/unbound, glifos faltantes, colores fuera del tema, migraciones, golden images con tolerancia generadas en el contenedor de CI.
- **Kit de providers**: respuestas grabadas y redactadas; datos válidos por capability; 401/429/timeout normalizados; ningún host fuera de `hosts`.
- **Scheduler**: dos widgets con la misma clave → un fetch; con `maxAgeMs` de 15 min y cuota holgada, el dato nunca supera 15 min; con cuota corta, el intervalo se estira y se emite un aviso.
- **Coordinador**: la función de transición con entradas; con reloj falso y la política HAT E, los casos de [ADR-0005](adr/0005-coordinador-de-refresh.md) (coalescing, cooldown de 180 s desde el fin de `present()`, `sleep()` en todos los caminos, nunca dos `present()` simultáneos, un salto del reloj de pared no acorta el cooldown, regla de arranque).
- **Render**: un widget que tira error produce un tile de error y el resto del frame es igual al golden.
- **Vault y API**: el secreto no aparece en la DB en claro, en respuestas, en logs ni en eventos.
- **Hardware** (manual por release, respetando 180 s): SPI, timeout de BUSY, sleep/re-init; botones sin conflicto de pines sólo si hay botones instalados.

Nada de tests tautológicos (verificar que un mock devuelve lo que se le configuró, o que una constante vale lo que vale).

## 10. Índice de decisiones

Ver [`docs/adr/README.md`](adr/README.md).
