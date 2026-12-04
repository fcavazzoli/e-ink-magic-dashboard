# ADR-0005 — Coordinador de refresh del display

- **Estado:** Propuesto
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §2.2, §9.3, §9.4; INV-007, INV-008, INV-011, INV-015

## Contexto

El HAT (E) tarda ~25 s por refresh, el fabricante pide ≥180 s entre refreshes, sleep después de cada uno y al menos un refresh cada 24 h. No soporta refresh parcial.

## Decisión

- Un único `RefreshCoordinator` en `apps/server` es dueño del `DisplayAdapter` activo. Nada más tiene referencia al adaptador.
- Entradas: `requestRefresh(reason)` desde polling, API, botones y el timer de mantenimiento.
- Máquina de estados del RFP §9.3: `IDLE → PREPARING → RENDERING → TRANSFERRING → WAITING_BUSY → SLEEPING → IDLE`, con `ERROR → RECOVERING → IDLE | DEGRADED`.
- Pedidos que llegan durante un refresh o durante el cooldown se **coalescen** en uno solo.
- Cooldown mínimo: **180 s** para e-paper. Configurable sólo hacia arriba. El adaptador declara su propio mínimo (0 para archivo/LCD).
- Si el hash del frame no cambió, no se refresca, salvo el refresh de mantenimiento cada **24 h** **[Propuesto]**.
- `sleep()` se llama en un `finally`: también cuando `present()` falla o vence el timeout de BUSY (INV-008).
- El tiempo se inyecta (`Clock`) para testear cooldown y coalescing sin esperas reales.
- Modo desarrollo: el adaptador de archivo/LCD puede simular 25 s/180 s con un flag explícito. Los tests del coordinador siempre usan los valores reales.

## Consecuencias

- Cambiar de dashboard con un botón puede tardar hasta 180 s + 25 s en verse en el e-paper. El editor y el estado del dispositivo deben mostrar "refresh programado para HH:MM".

## Preguntas abiertas

- Intervalos finales por dashboard (RFP §18.13).
- ¿Un cambio de dashboard pedido con un botón espera el cooldown completo, o tiene prioridad? Propuesta: espera; el fabricante manda.
