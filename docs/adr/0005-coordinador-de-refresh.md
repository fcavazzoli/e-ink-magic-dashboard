# ADR-0005 — Coordinador de refresh, bus de eventos y comandos

- **Estado:** Aceptado (tano, 2026-12-04). Propuesto: ventana de coalescing, reintentos y backoff
- **Revisado:** 2026-12-04, especificación completa de la máquina de estados (revisión de diseño). Los intervalos de polling siguen pendientes (RFP §18.13)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §2.2, §9.3, §9.4; INV-007, INV-008, INV-011, INV-015, INV-017; [revisión de patrones](../design-patterns.md) C6, C7, C10; [ADR-0012](0012-display-profile.md), [ADR-0017](0017-preparar-refresh-parcial.md)

## Contexto

El HAT (E) tarda entre 12 y 25 s por refresh según la fuente (se mide en Fase 0, [ADR-0009](0009-formato-e6-hat-e.md)). El fabricante pide ≥180 s entre refreshes, sleep después de cada uno y al menos un refresh cada 24 h. No tiene refresh parcial **soportado oficialmente**; existe un comando de ventana (0x83) sin probar en este panel ([ADR-0017](0017-preparar-refresh-parcial.md)). Muchas cosas quieren cambiar la pantalla: datos nuevos, el editor, botones (si hay), timers.

## Decisión

### Bus de eventos (Observer, C6)

- `apps/server` tiene un bus en memoria, tipado con la unión `DomainEvent` de `@magicdashboard/types` ([architecture §5](../architecture.md#5-contratos-centrales)).
- Los módulos publican hechos y no se conocen entre sí. El scheduler no sabe que existe un coordinador; el endpoint SSE del editor es un suscriptor más.
- Implementación: `EventEmitter` de Node con un wrapper tipado, sin librerías. El wrapper:
  - entrega cada evento en el **siguiente tick**, en orden FIFO, nunca de forma reentrante;
  - aísla errores por suscriptor (también los asíncronos): uno que falla no corta a los demás ni al publicador.
- **SSE al editor:** sólo tipos e ids de eventos, nunca datos. Si el socket no da abasto, se descartan eventos intermedios y al reconectar se manda el estado actual.

### Comandos (Command, C7)

- Toda acción del dispositivo es un `Command` (unión en [architecture §5](../architecture.md#5-contratos-centrales)), incluido borrar una conexión (`connection.delete`), que también es destructivo (INV-017).
- Botones (si hay), API y tareas del sistema **emiten** comandos a un despachador; nunca llaman a la lógica directo. La misma acción tiene una sola implementación (su **handler**).
- Los timers **internos del coordinador** (coalescing, cooldown, backoff, mantenimiento) no emiten comandos: son parte de su máquina de estados y la función de transición los ve como la entrada `timer.fired`. Pasarlos por el despachador agregaría auditoría de algo que no pidió nadie y un camino más para refrescar el panel.
- `display.refresh` tiene handler: publica `refresh.requested { force: true }`. El coordinador escucha ese evento; `command.issued` es sólo auditoría.
- El despachador exige `confirmed: true` en los destructivos (INV-017), **ejecuta el handler** y después publica `command.issued` (redactado, sin `psk`) para auditoría. El bus no se usa para ejecutar comandos.
- En el MVP el despachador es una función con un mapa `tipo → handler`. La auditoría persistida (`AuditEvent`) llega con los botones y los comandos destructivos.
- La asignación botón → comando es configuración ([ADR-0008](0008-botonera-y-reset.md)).

### Coordinador (Mediator acotado)

- Un único `RefreshCoordinator`, creado en la raíz de composición del servidor (sin Singleton). Es el único que tiene el **adaptador** del display (`DisplayDevice`, [ADR-0012](0012-display-profile.md)) (INV-015). Las partes puras del perfil las pueden leer otros (preview, editor).
- Responsabilidad acotada: **decide cuándo** refrescar. Qué se dibuja lo resuelve el renderer; cómo se presenta, el `DisplayProfile`.
- Escucha `snapshot.updated` y `snapshot.stale` (sólo de claves del dashboard activo), `dashboard.changed` y `dashboard.deleted` (si es el activo), `dashboard.activated` y `refresh.requested`. El ejecutor convierte los eventos de dashboard en `active.updated` (con las claves nuevas) y `transition` filtra los snapshots con `ctx.activeKeys`.
- No cambia de dashboard: eso lo hace el handler de `dashboard.next`/`prev`/`activate`, que persiste el activo y publica `dashboard.activated`.
- **Renderiza en el momento del refresh**, con los snapshots de ese momento. La ventana de coalescing (abajo) también da tiempo a los pedidos en vuelo de un dashboard recién activado.

### Máquina de estados (State liviano, C10)

Función pura en `packages/core`. Los efectos los ejecuta el coordinador con un `switch`, sin intérprete genérico, y cada resultado vuelve a entrar como una entrada nueva (`render.done`, `present.failed`…). Se testea sin hardware y sin esperas, con `nowMono` falso. Este bloque compila con `tsc --strict` junto con [architecture §5](../architecture.md#5-contratos-centrales) (verificado 2026-12-04).

```ts
// packages/core — coordinador de refresh: función pura (ADR-0005)
import type { DashboardId, DomainEvent, PresentRequest, RefreshPolicy, SnapshotKey } from './types';

export type RefreshReason = 'data' | 'dashboard' | 'manual' | 'maintenance' | 'boot';
export type Pending = { force: boolean; reason: RefreshReason; sinceMono: number };

export type CoordinatorState =
  | { name: 'BOOTING' }                                // antes de la entrada `boot`
  | { name: 'IDLE' }
  | { name: 'WAITING' }                                // hay pedido pendiente; espera coalescing y cooldown
  | { name: 'PREPARING'; job: Pending }                // render + toPalette + encode (lo hace el ejecutor)
  | { name: 'PRESENTING'; job: Pending; hash: string } // adapter.present()
  | { name: 'SLEEPING'; after: 'ok' | 'failed' | 'shutdown' }
  | { name: 'RECOVERING' }                             // espera de backoff
  | { name: 'DEGRADED' }
  | { name: 'STOPPED' };

export type CoordinatorContext = {
  policy: RefreshPolicy;
  coalesceMs: number;                                 // 10 000 [PROPUESTA]
  backoffMs: readonly number[];                       // [180_000, 360_000, 720_000] [PROPUESTA]
  activeDashboardId: DashboardId | null;
  activeKeys: ReadonlySet<SnapshotKey>;
  pending: Pending | null;                            // pedidos coalescidos que todavía no empezaron
  lastPresentEndMono: number | null;                  // fin del último present() (ok o fallido): base del cooldown
  lastPresented: { hash: string; valid: boolean } | null;
  attempt: number;                                    // fallas consecutivas (render o present)
  timer: { atMono: number; purpose: 'due' | 'backoff' | 'maintenance' } | null; // un solo timer
  shutdownRequested: boolean;
};

export type CoordinatorInput =
  | { type: 'boot'; activeDashboardId: DashboardId | null; activeKeys: readonly SnapshotKey[];
      lastRefresh: { sameBoot: boolean; endMono: number } | null }
  | { type: 'active.updated'; activeDashboardId: DashboardId | null; activeKeys: readonly SnapshotKey[] } // tras dashboard.activated/changed/deleted del activo
  | Extract<DomainEvent, { type: 'snapshot.updated' | 'snapshot.stale' | 'refresh.requested' }>
  | { type: 'timer.fired' }
  | { type: 'render.done'; hash: string; request: PresentRequest }  // hash del frame final (después de toPalette)
  | { type: 'render.failed'; reason: string }
  | { type: 'present.done' }
  | { type: 'present.failed'; reason: string }                       // incluye timeout de BUSY
  | { type: 'sleep.done' }
  | { type: 'sleep.failed'; reason: string }                         // ni siquiera pudo cortar PWR
  | { type: 'shutdown' };

export type CoordinatorEffect =
  | { type: 'render'; dashboardId: DashboardId }       // con los snapshots de ese momento
  | { type: 'present'; request: PresentRequest }
  | { type: 'sleep' }
  | { type: 'setTimer'; atMono: number }               // reemplaza al anterior
  | { type: 'cancelTimer' }
  | { type: 'announceSchedule'; atMono: number | null }// el ejecutor publica refresh.scheduled con hora de pared (o null)
  | { type: 'publish'; event: Extract<DomainEvent, { type: 'refresh.completed' | 'refresh.failed' }> }
  | { type: 'persistLastRefresh'; endMono: number }    // junto con clock.bootId()
  | { type: 'stopped' };                               // el ejecutor llama adapter.dispose()

export type Transition = (
  state: CoordinatorState,
  ctx: CoordinatorContext,
  input: CoordinatorInput,
  nowMono: number,
) => { state: CoordinatorState; ctx: CoordinatorContext; effects: CoordinatorEffect[] };
```

Los nueve estados del RFP §9.3 se reducen: `RENDERING` se une a `PREPARING`, y `TRANSFERRING` + `WAITING_BUSY` se unen a `PRESENTING`, porque `adapter.present()` es una sola operación asíncrona que transfiere y espera BUSY con timeout; el coordinador no puede distinguirlas. `ERROR` no es un estado: toda falla de `present()` pasa por `SLEEPING` (sleep obligatorio) y después por `RECOVERING` o `DEGRADED`. Se agregan `BOOTING`, `WAITING` (coalescing y cooldown) y `STOPPED`.

### Quién hace qué

- **`transition`** (puro, en `core`): decide. No conoce frames, hora de pared, uptime ni `snapshotKey`.
- **El ejecutor** (en `apps/server`, que puede importar `display` y `capabilities`) ejecuta los efectos y devuelve sus resultados como entradas:
  - antes de todo llama `adapter.initialize()` (sólo abre puertos) y manda `boot` con el último refresh persistido y las claves del dashboard activo;
  - traduce `dashboard.activated`, y `dashboard.changed`/`dashboard.deleted` del activo, en `active.updated` con las claves nuevas (calculadas con `snapshotKey`);
  - `render`: arma los `SlotState` con los snapshots de ese momento, renderiza, aplica `toPalette`, calcula el **hash** (sha256 de los bytes del frame final) y `encode`, y responde `render.done { hash, request }`. Guarda el frame final para un futuro `diffBounds` ([ADR-0017](0017-preparar-refresh-parcial.md));
  - `announceSchedule { atMono }`: publica `refresh.scheduled` con `at` en hora de pared (`clock.wallNow() + (atMono − ahora)`), o `null` si el reloj no está sincronizado o `atMono` es `null`;
  - `persistLastRefresh { endMono }`: guarda `{ bootId, endMono }`. Como `monotonicNow()` cuenta desde el arranque del sistema, `endMono` también es uptime;
  - `stopped`: llama `adapter.dispose()`.

### Definiciones

- **Pedido:** `refresh.requested`; `active.updated`; `snapshot.updated`/`snapshot.stale` de una clave que está en `ctx.activeKeys` (los demás se ignoran); el timer de mantenimiento. Un pedido tiene `force` (`refresh.requested` y mantenimiento: `true`; el resto: `false`) y `reason`.
- **Coalescer** un pedido: si no hay `pending`, `pending = { force, reason, sinceMono: now }`; si hay, `pending.force ||= force` y se conserva `sinceMono`.
- **`due(ctx)`** = `max(pending.sinceMono + (pending.force ? 0 : coalesceMs), lastPresentEndMono + minIntervalMs)` (sin `lastPresentEndMono`, sólo el primer término).
- **Ir a `WAITING`:** `setTimer(due, 'due')` + `announceSchedule(due)`.
- **Ir a `IDLE`:** si la política tiene `maintenanceEveryMs`, `setTimer(base + maintenanceEveryMs, 'maintenance')` con `base = lastPresentEndMono ?? now`; si no, `cancelTimer`. Siempre `announceSchedule(null)`.
- **Falla** (`render.failed`, `present.failed`): `attempt += 1` y se publica `refresh.failed`. Con `attempt ≤ backoffMs.length` (3) se reintenta tras `backoffMs[attempt − 1]` (180, 360, 720 s): **1 intento + 3 reintentos**; la 4.ª falla seguida lleva a `DEGRADED`.
- **Retomar** después de una falla: `RECOVERING` con `setTimer(max(now + backoff, lastPresentEndMono + minIntervalMs), 'backoff')`, o `DEGRADED` si se agotaron los reintentos.

### Tabla de transiciones

Una celda vacía significa **ignorar** (sin cambio de estado ni efectos). "Coalescer" no cambia de estado salvo que se indique.

| Estado | Pedido | `timer.fired` | Resultado de un efecto | `shutdown` |
|---|---|---|---|---|
| `BOOTING` | — | — | `boot`: fija dashboard y claves activos. `lastRefresh` con el mismo boot → `lastPresentEndMono = endMono`; con otro boot → `lastPresentEndMono = 0` (el primer refresh espera `uptime ≥ minIntervalMs`); sin `lastRefresh` (primer arranque) → sin espera. Coalesce un pedido `reason: 'boot'`, `force: false` → `WAITING` | `sleep` → `SLEEPING{shutdown}` |
| `IDLE` | Coalescer → `WAITING` | (mantenimiento) pedido `force` → `WAITING` | — | `cancelTimer`, `sleep` → `SLEEPING{shutdown}` |
| `WAITING` | Coalescer; si `due` cambió, `setTimer` y `announceSchedule` | Sin dashboard activo → `pending = null`, `IDLE`. Si no, `job = pending`, `pending = null`, efecto `render` → `PREPARING` | — | `cancelTimer`, `sleep` → `SLEEPING{shutdown}` |
| `PREPARING` | Coalescer (queda para después) | — | `render.done`: si `!job.force`, `lastPresented.valid` y `hash === lastPresented.hash` → se saltea: `attempt = 0`, y `WAITING` si hay `pending`, si no `IDLE` (**no consume cooldown**). Si no → efecto `present` → `PRESENTING`. `render.failed`: falla (no hubo `present`, no hace falta `sleep`) → retomar | `shutdownRequested = true`; al llegar el resultado, `sleep` → `SLEEPING{shutdown}` |
| `PRESENTING` | Coalescer | — | `present.done`: `lastPresented = { hash, valid: true }`, `lastPresentEndMono = now`, `persistLastRefresh`, publica `refresh.completed`, `attempt = 0`, `sleep` → `SLEEPING{ok}`. `present.failed`: `lastPresented.valid = false`, `lastPresentEndMono = now` (**consume cooldown**), `persistLastRefresh`, falla, `sleep` → `SLEEPING{failed}` | `shutdownRequested = true` (espera el resultado; `present` tiene timeout de BUSY) |
| `SLEEPING` | Coalescer | — | `sleep.done`: con `shutdownRequested` → `stopped` → `STOPPED`; `{ok}` → `WAITING` si hay `pending`, si no `IDLE`; `{failed}` → retomar. `sleep.failed` (ni siquiera cortó PWR): publica `refresh.failed`, `lastPresented.valid = false`; con `shutdownRequested` → `STOPPED`, si no → `DEGRADED` | `shutdownRequested = true` |
| `RECOVERING` | Coalescer; un pedido `force` no acorta el backoff | `job = pending ?? { force: true, reason: 'manual', sinceMono: now }`, `pending = null`, `render` → `PREPARING` | — | `cancelTimer`, `sleep` → `SLEEPING{shutdown}` |
| `DEGRADED` | `force` → `attempt = 0`, coalescer → `WAITING`. Sin `force` → coalescer y quedarse | (mantenimiento) `attempt = 0`, pedido `force` → `WAITING`: un intento cada 24 h aunque esté degradado | — | `cancelTimer`, `sleep` → `SLEEPING{shutdown}` |
| `STOPPED` | — | — | — | — |

Al entrar a `DEGRADED` se arma el timer de mantenimiento igual que en `IDLE`. `sleep()` es válido aunque nunca se haya presentado: el adaptador sólo asegura el panel dormido y PWR cortado ([ADR-0012](0012-display-profile.md)).

### Reglas de refresh

- **Coalescing [PROPUESTA]:** ventana de 10 s desde el primer pedido (`coalesceMs`). También le da tiempo a los pedidos en vuelo de un dashboard recién activado y a los datos del arranque. Un pedido `force` no espera la ventana, sólo el cooldown.
- **Cooldown:** `refreshPolicy.minIntervalMs` (180 s en HAT E, 0 en archivo/LCD), contado desde el **fin** de `present()`, exitoso o fallido. Configurable sólo hacia arriba.
- **Frame igual:** se compara el hash del frame final (después de `toPalette`) con el del último presentado válido. Saltear no consume cooldown. Los pedidos `force` (manual, mantenimiento) no se saltean.
- **Reintentos [PROPUESTA]:** 1 intento + 3 reintentos con backoff 180, 360 y 720 s; la 4.ª falla seguida → `DEGRADED`. Se sale de `DEGRADED` con un pedido manual o con el intento de mantenimiento (cada 24 h) que salga bien.
- **Sleep obligatorio:** todo camino que pasó por `present()` termina en `SLEEPING` (INV-008). `adapter.sleep()` siempre corta PWR, aunque el comando de sleep falle; sólo rechaza si tampoco pudo cortar PWR ([ADR-0012](0012-display-profile.md), [ADR-0009](0009-formato-e6-hat-e.md)).
- **Mantenimiento:** si pasan `maintenanceEveryMs` (24 h en HAT E) desde el último `present()`, se pide un refresh `force`.
- **Tiempo:** todo usa `nowMono` = `clock.monotonicNow()`, que cuenta desde el arranque del sistema; un salto del reloj de pared no acorta nada. La hora de pared sólo aparece en el ejecutor (`announceSchedule`).
- **Regla de arranque:** si el último refresh persistido es del mismo boot (reinicio del proceso), el cooldown sigue desde su `endMono`; si es de otro boot, el primer refresh espera hasta `monotonicNow() ≥ minIntervalMs`. Un reinicio en loop no refresca el panel más de una vez cada 180 s.
- **Apagado (SIGTERM):** ver la columna `shutdown`. Siempre termina con el panel dormido y PWR cortado, y en `STOPPED`.
- El `Clock` se inyecta para testear sin esperas reales.
- **Modo desarrollo:** la raíz de composición puede usar `fileProfile` con una `refreshPolicy` más estricta (180 s) para simular el panel. Es la única excepción a no mezclar piezas de perfiles ([ADR-0012](0012-display-profile.md)) y sólo se activa con un flag explícito. Los tests de `transition` usan siempre la política real del perfil HAT E.

### Casos de test (criterios de la card del coordinador)

Con la política HAT E, `coalesceMs` 10 s y `nowMono` falso:

1. 5 pedidos en 10 s → un solo `render` y un solo `present`.
2. Un pedido a los 60 s del fin del anterior se presenta a los 180 s.
3. Un frame igual al último no llama a `present` y no corre el cooldown: un pedido con datos nuevos 30 s después se presenta sin esperar 180 s desde el salteado.
4. Un pedido manual (`force`) con frame igual sí presenta, y no espera la ventana de coalescing.
5. `present.failed` → efecto `sleep`; el reintento respeta el cooldown y presenta aunque el frame sea igual.
6. `sleep.failed` → `DEGRADED` y `refresh.failed`.
7. Cuatro fallas seguidas → `DEGRADED`, con backoffs de 180, 360 y 720 s entre ellas; un pedido manual sale de `DEGRADED`; un pedido sin `force` no.
8. En `DEGRADED`, el timer de mantenimiento produce un intento; si sale bien, `IDLE`.
9. Nunca hay dos `present` en curso, con cualquier secuencia de entradas (test de propiedad).
10. Un salto de +2 años del reloj de pared no cambia ningún `setTimer` (el reloj de pared no entra a `transition`).
11. `boot` con `lastRefresh` de otro boot y `nowMono` de 20 s → el primer `render` es a los 180 s; con el mismo boot y `endMono` hace 60 s → a los 120 s; sin `lastRefresh` → a los 10 s.
12. 24 h sin refresh en `IDLE` → un refresh `force`.
13. `shutdown` en `PRESENTING` → espera `present.done`, emite `sleep` y, con `sleep.done`, `stopped` → `STOPPED`. `shutdown` en `IDLE` → `sleep` → `STOPPED`.
14. `snapshot.updated` de una clave fuera de `activeKeys` no produce efectos.
15. Un pedido durante `PRESENTING` queda pendiente y se presenta después del cooldown.

## Consecuencias

- Cambiar de dashboard (desde el editor, la API o un botón) puede tardar hasta 10 s + 180 s + el tiempo de refresh en verse en el e-paper. El editor muestra "refresh programado para HH:MM" a partir del estado del coordinador (por SSE).
- Agregar un disparador nuevo (un webhook, un sensor) es emitir comandos existentes; no toca el coordinador.

## Preguntas abiertas

- Intervalos finales por dashboard (RFP §18.13).
- ¿Un cambio de dashboard espera el cooldown completo? Propuesta: sí; el fabricante manda.
- Refresh parcial: ver [ADR-0017](0017-preparar-refresh-parcial.md). Hoy `transition` siempre pide `mode: 'full'`.
