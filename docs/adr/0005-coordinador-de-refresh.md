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
- Escucha `snapshot.updated` y `snapshot.stale` (sólo de claves del dashboard activo), `dashboard.changed` y `dashboard.deleted` (si es el activo), `dashboard.activated` y `refresh.requested`. El filtro "claves del dashboard activo" lo aplica el coordinador antes de llamar a `transition`, con `ctx.activeKeys`.
- No cambia de dashboard: eso lo hace el handler de `dashboard.next`/`prev`/`activate`, que persiste el activo y publica `dashboard.activated`.
- **Renderiza en el momento del refresh**, con los snapshots de ese momento. La ventana de coalescing (abajo) también da tiempo a los pedidos en vuelo de un dashboard recién activado.

### Máquina de estados (State liviano, C10)

Función pura en `packages/core`. Los efectos los ejecuta el coordinador con un `switch`, sin intérprete genérico, y cada resultado vuelve a entrar como una entrada nueva (`render.done`, `present.failed`…). Se testea sin hardware y sin esperas, con `nowMono` falso. Este bloque compila con `tsc --strict` junto con [architecture §5](../architecture.md#5-contratos-centrales) (verificado 2026-12-04).

```ts
// packages/core — coordinador de refresh: función pura (ADR-0005)
import type { DashboardId, DomainEvent, Frame, IndexedFrame, SnapshotKey } from './types';
import type { PresentRequest, RefreshPolicy } from './display';

export type RefreshReason = 'data' | 'dashboard' | 'manual' | 'maintenance' | 'boot';

export type CoordinatorState =
  | { name: 'IDLE' }
  | { name: 'WAITING'; untilMono: number }             // ventana de coalescing o cooldown
  | { name: 'PREPARING' }                              // render + toPalette + encode
  | { name: 'PRESENTING' }                             // adapter.present(): transferir + BUSY
  | { name: 'SLEEPING'; after: 'ok' | 'failed' }       // adapter.sleep(), siempre
  | { name: 'RECOVERING'; untilMono: number }          // espera de backoff tras una falla
  | { name: 'DEGRADED' }                               // agotó reintentos; sale con un pedido manual o un refresh exitoso
  | { name: 'STOPPED' };

export type CoordinatorContext = {
  policy: RefreshPolicy;
  activeDashboardId: DashboardId | null;
  activeKeys: ReadonlySet<SnapshotKey>;               // claves del dashboard activo
  pending: { force: boolean; reason: RefreshReason } | null;
  lastPresentEndMono: number | null;                  // el cooldown corre desde acá
  lastMaintenanceMono: number | null;
  lastPresented: { frame: Frame | IndexedFrame; hash: string; valid: boolean } | null;
  attempt: number;                                    // reintentos consecutivos fallidos
  shutdownRequested: boolean;
};

// Entradas: eventos del bus que le interesan + resultados de sus propios efectos + timers internos
export type CoordinatorInput =
  | Extract<DomainEvent, { type: 'snapshot.updated' | 'snapshot.stale' | 'dashboard.changed' | 'dashboard.deleted' | 'dashboard.activated' | 'refresh.requested' }>
  | { type: 'timer.fired' }
  | { type: 'boot'; uptimeMs: number; lastRefresh: { sameBoot: boolean; endUptimeMs: number } | null }
  | { type: 'render.done'; frame: Frame | IndexedFrame; hash: string; request: PresentRequest }
  | { type: 'render.failed'; reason: string }
  | { type: 'present.done' }
  | { type: 'present.failed'; reason: string }        // incluye timeout de BUSY
  | { type: 'sleep.done' }
  | { type: 'sleep.failed'; reason: string }
  | { type: 'shutdown' };

export type CoordinatorEffect =
  | { type: 'render'; dashboardId: DashboardId }        // con los snapshots de ese momento
  | { type: 'present'; request: PresentRequest }
  | { type: 'sleep' }
  | { type: 'powerOff' }                                // si sleep() falló: corta PWR
  | { type: 'setTimer'; atMono: number }
  | { type: 'cancelTimer' }
  | { type: 'publish'; event: Extract<DomainEvent, { type: 'refresh.scheduled' | 'refresh.completed' | 'refresh.failed' }> }
  | { type: 'persistLastRefresh'; endUptimeMs: number };   // junto con clock.bootId()

export type Transition = (
  state: CoordinatorState,
  ctx: CoordinatorContext,
  input: CoordinatorInput,
  nowMono: number,
) => { state: CoordinatorState; ctx: CoordinatorContext; effects: CoordinatorEffect[] };
```

Los nueve estados del RFP §9.3 se reducen a ocho: `RENDERING` se une a `PREPARING`, y `TRANSFERRING` + `WAITING_BUSY` se unen a `PRESENTING`, porque `adapter.present()` es una sola operación asíncrona que transfiere y espera BUSY con timeout; el coordinador no puede distinguirlas. `ERROR` no es un estado: toda falla pasa por `SLEEPING` (sleep obligatorio) y después por `RECOVERING`. Se agregan `WAITING` (coalescing y cooldown) y `STOPPED` (apagado).

| Estado | Qué pasa | Sale con |
|---|---|---|
| `IDLE` | Nada en curso, nada pendiente | Un pedido → `WAITING` |
| `WAITING` | Hay un pedido pendiente; espera el fin de la ventana de coalescing y del cooldown | `timer.fired` → `PREPARING` |
| `PREPARING` | `render` + `toPalette` + `diffBounds` + `encode` | `render.done` → `PRESENTING`, o `IDLE` si el frame no cambió; `render.failed` → `RECOVERING` |
| `PRESENTING` | `adapter.present()` (incluye re-init tras sleep y BUSY con timeout) | `present.done` → `SLEEPING{ok}`; `present.failed` → `SLEEPING{failed}` |
| `SLEEPING` | `adapter.sleep()`, siempre | `sleep.done` → `IDLE`/`WAITING` (si `ok`) o `RECOVERING` (si `failed`); `sleep.failed` → efecto `powerOff` y lo mismo |
| `RECOVERING` | Espera de backoff | `timer.fired` → `PREPARING`; al agotar reintentos → `DEGRADED` |
| `DEGRADED` | No intenta solo | `refresh.requested` (manual) → `WAITING` |
| `STOPPED` | Apagado ordenado terminado | — |

### Reglas de refresh

- **Coalescing:** cualquier pedido abre (o se suma a) un solo pedido pendiente. La ventana de coalescing es de **10 s [PROPUESTA]** desde el primer pedido; `force` es `true` si alguno lo pidió.
- **Cooldown:** `refreshPolicy.minIntervalMs` del perfil (180 s en HAT E, 0 en archivo/LCD), contado desde el **fin** de `present()` (`lastPresentEndMono`). Configurable sólo hacia arriba. El pedido se ejecuta en `max(fin de coalescing, fin de cooldown)`.
- **Frame igual:** si `diffBounds(lastPresented.frame, nuevo)` es `null` y el último presentado es `valid`, no se presenta. **Saltear no consume cooldown.** Los pedidos manuales (`force`) y de mantenimiento no se saltean.
- **Falla:** un `present()` que falla **sí consume cooldown** (el panel pudo haber recibido corriente) y deja `lastPresented.valid = false`, así el siguiente refresh es completo y no se saltea.
- **Reintentos [PROPUESTA]:** 3 intentos con backoff de 180 s, 360 s y 720 s; después `DEGRADED`. Se sale de `DEGRADED` con un pedido manual o con el próximo refresh exitoso. `refresh.failed` se publica en cada falla.
- **Sleep obligatorio:** todo camino que pasó por `present()` termina en `SLEEPING` (INV-008). Si `sleep()` falla, el efecto `powerOff` corta PWR (GPIO 18) y el próximo `present()` re-inicializa.
- **Mantenimiento:** si pasan `refreshPolicy.maintenanceEveryMs` (24 h en HAT E) sin refresh, se pide uno con `force` (`reason: 'maintenance'`).
- **Tiempo:** todo lo anterior usa `nowMono` (`clock.monotonicNow()`); un salto del reloj de pared no acorta nada. `refresh.scheduled.at` se publica en hora de pared (ISO) sólo para mostrar; es `null` si el reloj no está sincronizado.
- **Regla de arranque:** al iniciar, el coordinador lee el último refresh persistido (`bootId`, `endUptimeMs`). Si el `bootId` es el mismo (reinicio del proceso), el cooldown sigue desde `endUptimeMs`. Si cambió (reinicio del sistema), el primer refresh espera hasta `uptimeMs ≥ minIntervalMs`: un reinicio en loop no refresca el panel más de una vez cada 180 s.
- **Apagado (SIGTERM):** si hay un `present()` en curso, se espera a que termine (tiene timeout de BUSY) y se duerme; si no, se duerme enseguida. Después `STOPPED`.
- El `Clock` se inyecta para testear sin esperas reales.
- Modo desarrollo: el perfil de archivo/LCD puede simular el tiempo de refresh y 180 s con un flag explícito. Los tests del coordinador usan siempre la `refreshPolicy` real del perfil HAT E, que existe desde Fase 1.
- Publica `refresh.scheduled`, `refresh.completed` y `refresh.failed`, y persiste el último refresh (`persistLastRefresh`).

### Casos de test (criterios de la card del coordinador)

Con la política HAT E y reloj falso:

1. 5 pedidos en 10 s → un solo `present()`.
2. Un pedido a los 60 s del fin del anterior se presenta a los 180 s.
3. Un frame igual al último no llama a `present()` y no corre el cooldown: un pedido con datos nuevos 30 s después se presenta sin esperar 180 s desde el salteado.
4. Un pedido manual con frame igual sí presenta.
5. `present()` que falla → `sleep()` se llama, el próximo intento respeta el cooldown y presenta aunque el frame sea igual.
6. `sleep()` que falla → efecto `powerOff`.
7. Tres fallas seguidas → `DEGRADED`; un pedido manual sale de `DEGRADED`.
8. Nunca hay dos `present()` en curso, con cualquier secuencia de entradas (test de propiedad).
9. Un salto de +2 años del reloj de pared no acorta un cooldown en curso.
10. Arranque con `bootId` distinto y `uptimeMs` de 20 s → el primer refresh espera hasta los 180 s de uptime.
11. 24 h sin cambios → un refresh de mantenimiento.
12. `shutdown` durante `PRESENTING` → espera `present.done`, duerme y termina en `STOPPED`.

## Consecuencias

- Cambiar de dashboard (desde el editor, la API o un botón) puede tardar hasta 10 s + 180 s + el tiempo de refresh en verse en el e-paper. El editor muestra "refresh programado para HH:MM" a partir del estado del coordinador (por SSE).
- Agregar un disparador nuevo (un webhook, un sensor) es emitir comandos existentes; no toca el coordinador.

## Preguntas abiertas

- Intervalos finales por dashboard (RFP §18.13).
- ¿Un cambio de dashboard espera el cooldown completo? Propuesta: sí; el fabricante manda.
- Refresh parcial: ver [ADR-0017](0017-preparar-refresh-parcial.md). Hoy `transition` siempre pide `mode: 'full'`.
