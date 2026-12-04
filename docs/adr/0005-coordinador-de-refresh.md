# ADR-0005 — Coordinador de refresh, bus de eventos y comandos

- **Estado:** Aceptado (tano, 2026-12-04, revisión de patrones y revisión de 10 revisores). Los intervalos finales siguen pendientes (RFP §18.13)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §2.2, §9.3, §9.4; INV-007, INV-008, INV-011, INV-015, INV-017; [revisión de patrones](../design-patterns.md) C6, C7, C10; [ADR-0012](0012-display-profile.md)

## Contexto

El HAT (E) tarda ~25 s por refresh, el fabricante pide ≥180 s entre refreshes, sleep después de cada uno y al menos un refresh cada 24 h. No soporta refresh parcial. Muchas cosas quieren cambiar la pantalla: datos nuevos, el editor, botones, timers.

## Decisión

### Bus de eventos (Observer, C6)

- `apps/server` tiene un bus en memoria, tipado con la unión `DomainEvent` de `core` ([architecture §5](../architecture.md#5-contratos-centrales)).
- Los módulos publican hechos y no se conocen entre sí. El scheduler no sabe que existe un coordinador; el endpoint SSE del editor es un suscriptor más.
- Implementación: `EventEmitter` de Node con un wrapper tipado, sin librerías. El wrapper:
  - entrega cada evento en el **siguiente tick**, en orden FIFO, nunca de forma reentrante;
  - aísla errores por suscriptor (también los asíncronos): uno que falla no corta a los demás ni al publicador.
- **SSE al editor:** sólo tipos e ids de eventos, nunca datos. Si el socket no da abasto, se descartan eventos intermedios y al reconectar se manda el estado actual.

### Comandos (Command, C7)

- Toda acción del dispositivo es un `Command` (unión en [architecture §5](../architecture.md#5-contratos-centrales)), incluido borrar una conexión (`connection.delete`), que también es destructivo (INV-017).
- Botones, API y timers **emiten** comandos a un despachador; nunca llaman a la lógica directo. La misma acción tiene una sola implementación (su **handler**).
- El despachador exige `confirmed: true` en los destructivos (INV-017), **ejecuta el handler** y después publica `command.issued` (redactado, sin `psk`) para auditoría. El bus no se usa para ejecutar comandos.
- En el MVP el despachador es una función con un mapa `tipo → handler`. La auditoría persistida (`AuditEvent`) llega con los botones y los comandos destructivos.
- La asignación botón → comando es configuración ([ADR-0008](0008-botonera-y-reset.md)).

### Coordinador (Mediator acotado)

- Un único `RefreshCoordinator`, creado en la raíz de composición del servidor (sin Singleton). Es el único que tiene referencia al `DisplayProfile` activo (INV-015).
- Responsabilidad acotada: **decide cuándo** refrescar. Qué se dibuja lo resuelve el renderer; cómo se presenta, el `DisplayProfile`.
- Escucha `snapshot.updated` y `snapshot.stale` (sólo de claves del dashboard activo), `dashboard.changed` (si es el activo), `dashboard.activated`, `command.issued` con `display.refresh`, y el timer de mantenimiento.
- No cambia de dashboard: eso lo hace el handler de `dashboard.next`/`prev`/`activate`, que persiste el activo y publica `dashboard.activated`.
- **Renderiza en el momento del refresh**, con los snapshots de ese momento. Tras un cambio de dashboard espera unos segundos a los pedidos en vuelo de sus claves.

### Máquina de estados (State liviano, C10)

- Estados del RFP §9.3: `IDLE → PREPARING → RENDERING → TRANSFERRING → WAITING_BUSY → SLEEPING → IDLE`, con `ERROR → RECOVERING → IDLE | DEGRADED`.
- Se implementa como **unión discriminada + función pura** `transition(state, event) → { state, effects }`. El compilador verifica que cada estado maneje cada evento, y se testea sin hardware.
- Los efectos (renderizar, presentar, dormir, programar timer) se ejecutan con un `switch` en el propio coordinador, sin un intérprete genérico.
- No se usa una clase por estado: con nueve estados estables sería más código para el mismo resultado.

### Reglas de refresh

- Pedidos que llegan durante un refresh o durante el cooldown se **coalescen** en uno solo.
- Cooldown: `refreshPolicy.minIntervalMs` del `DisplayProfile` (180 s para HAT E, 0 para archivo/LCD). Configurable sólo hacia arriba.
- Si el hash del frame no cambió, no se refresca, salvo el mantenimiento de `refreshPolicy.maintenanceEveryMs` (24 h en HAT E).
- `sleep()` se llama en un `finally`: también cuando `present()` falla o vence el timeout de BUSY (INV-008).
- **Tiempo:** cooldown, timeouts y mantenimiento usan `clock.monotonicNow()`; un salto del reloj de pared (NTP después del arranque, la Pi 2 no tiene RTC) no los acorta. El último refresh se persiste con el boot id y el tiempo desde el arranque, así un reinicio en loop no refresca el panel más de una vez cada 180 s.
- Publica `refresh.scheduled`, `refresh.completed` y `refresh.failed`.
- El `Clock` se inyecta para testear sin esperas reales.
- Modo desarrollo: el perfil de archivo/LCD puede simular 25 s/180 s con un flag explícito. Los tests del coordinador usan siempre la `refreshPolicy` real del perfil HAT E, que existe desde Fase 1.
- Apagado ordenado (SIGTERM): termina o aborta el refresh en curso y siempre deja el panel en sleep.

## Consecuencias

- Cambiar de dashboard con un botón puede tardar hasta 180 s + 25 s en verse en el e-paper. El editor muestra "refresh programado para HH:MM" a partir del estado del coordinador (por SSE).
- Agregar un disparador nuevo (un webhook, un sensor) es emitir comandos existentes; no toca el coordinador.

## Preguntas abiertas

- Intervalos finales por dashboard (RFP §18.13).
- ¿Un cambio de dashboard pedido con un botón espera el cooldown completo? Propuesta: sí; el fabricante manda.
