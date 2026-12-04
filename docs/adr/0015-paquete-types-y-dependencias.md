# ADR-0015 — Paquete `types`, `fonts`, `plugin-testing` y tabla de dependencias

- **Estado:** Aceptado (tano, 2026-12-04)
- **Fecha:** 2026-12-04
- **Relacionado:** [architecture §4–§5](../architecture.md#4-estructura-del-repo); [ADR-0001](0001-monorepo-turborepo.md), [ADR-0011](0011-widgets-y-providers-como-plugins.md), [ADR-0012](0012-display-profile.md); AGENTS.md "Cómo escribir código"

## Contexto

La revisión de diseño del 2026-12-04 encontró que la tabla de dependencias de architecture §4 no se podía construir:

- `Theme` estaba en `display`, pero lo necesitan `sdk/widget` (prop `theme` del widget) y `renderer`. `sdk` sólo podía depender de `capabilities` y `display` sólo de `core`: ningún paquete era visible para todos.
- `Frame` lo produce `renderer` y lo consume `display`, sin un paquete común.
- `sdk/testing` necesita el renderer para las golden images, y el renderer depende de `sdk`: un ciclo.
- El registro de fuentes estaba en `renderer`, que tiene Satori y un rasterizador nativo; el editor lo importaba para las fuentes y arrastraba código nativo al navegador.
- `core` debía validar widgets desconocidos y `renderer` debía dibujarlos, pero ninguno de los dos podía importar `widgets`.

## Decisión

- **`packages/types`** (`@magicdashboard/types`, depende sólo de `zod`): tipos puros y schemas chicos que usan todos. `Frame`, `IndexedFrame`, `Rgb`, `Rect`, `Tile`, `PaletteEntry`, `Theme`, `Ctx`, `SlotState`, `ImageRef`, `SnapshotKey`, `Snapshot`, ids, `Dashboard`/`WidgetInstance`/`Binding`, `Clock`, `Command`, `RedactedCommand`, `DomainEvent`. Sin lógica salvo los schemas. El nombre lo eligió tano (se descartaron `contracts`, `kernel` y `shared`).
- **Scope npm `@magicdashboard`** para todos los paquetes (tano, 2026-12-04; reemplaza al provisorio `@eink`).
- **`packages/fonts`**: archivos de fuentes subset, licencias y metadata. Sin código de runtime; lo usan el renderer, el editor (`@font-face`) y el kit ([ADR-0016](0016-fuentes-y-temas.md)).
- **`packages/plugin-testing`**: el kit de tests de widgets y providers (antes `sdk/testing`). Depende de `sdk`, `renderer`, la entrada pura de `display` y `fonts`. Rompe el ciclo.
- **`sdk/manifest`**: entrada sin runtime (`defineProviderManifest`, `apiKey`, `bearer`) para los `manifest.ts` de providers, que el editor importa.
- **`display` con dos entradas**: `.` pura y `./adapters` sólo servidor ([ADR-0012](0012-display-profile.md)).
- **Registros inyectados:** `core` y `renderer` reciben un `WidgetRegistry` (tipo de `sdk/widget`); la raíz de composición del servidor y el editor lo arman con `@magicdashboard/widgets`.
- La tabla de dependencias vigente es la de [architecture §4](../architecture.md#dependencias-permitidas); ESLint (`eslint-plugin-boundaries`) la hace cumplir.

## Consecuencias

- El grafo de paquetes no tiene ciclos: `types` → `capabilities` → `sdk` → `renderer` → `plugin-testing`; `display` y `fonts` cuelgan de `types` o de nada.
- Un cambio en `types` re-testea todo el monorepo (Turborepo). Es intencional: son los contratos. Cambios sólo aditivos, como en `capabilities`.
- `core` queda para la lógica de dominio (validación con registro, despachador, coordinador), sin tipos compartidos.

## Preguntas abiertas

- Ninguna.
