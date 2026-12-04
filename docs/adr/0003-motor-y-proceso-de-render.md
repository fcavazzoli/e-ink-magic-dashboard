# ADR-0003 — Motor de render y proceso vs módulo

- **Estado:** Aceptado en parte (JSX con Satori, render por tile, contrato). Propuesto: rasterizador por defecto (`@resvg/resvg-js` detrás de un puerto), PNG con `fast-png` y umbrales del benchmark. Pendiente: elección final tras el benchmark en Pi 2 del final de la Fase 1 (rasterizador y proceso aparte)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §3.1, §9.2, §18.7; INV-005, INV-016; [ADR-0010](0010-plataforma-os-y-node.md), [ADR-0011](0011-widgets-y-providers-como-plugins.md), [ADR-0012](0012-display-profile.md); [revisión](../review-2026-12-04.md) F7

## Contexto

Hay que convertir `dashboard + snapshots` en un frame estático 800×480 sin navegador abierto, en una Pi 2 (1 GB, ARMv7, Node 22). El RFP desaconseja Chromium como dependencia obligatoria.

## Lo que está decidido (se puede implementar)

- **Los widgets son JSX** ([ADR-0011](0011-widgets-y-providers-como-plugins.md)). El motor tiene que aceptar JSX: **Satori** (JSX → SVG) es el layout.
- **Render por tile:** cada widget se renderiza a un bitmap RGBA de su caja; un widget que falla produce un tile de error sin romper el resto. Los tiles se componen por `zIndex` sobre el fondo en un `Frame` 800×480. El dithering se hace una sola vez, sobre el frame compuesto ([ADR-0012](0012-display-profile.md)).
- **Contrato:** `renderDashboard(dashboard, slots, { registry, theme, fonts, assetsFor, ctx }) → Promise<Frame>` (Satori es asíncrono). `slots` es un `Map<WidgetInstanceId, Record<string, SlotState | SlotState[]>>` ya resuelto: lo arma `core` con los snapshots, `snapshotKey` y `toSlotState`, así el renderer no depende de `capabilities`. `assetsFor(instance)` devuelve el `Assets` de ese widget (sus archivos locales y las imágenes de sus datos), determinista para la misma entrada (`ctx.now` redondeado al minuto o `null`). El `WidgetRegistry` se **inyecta**: el renderer nunca importa `widgets` ([ADR-0015](0015-paquete-types-y-dependencias.md)).
- **Fuentes:** las de `packages/fonts` ([ADR-0016](0016-fuentes-y-temas.md)), subset e incluidas en el repo, cargadas una vez en memoria y reutilizadas. Sin fuentes del sistema.
- Corre dentro de `apps/server` hasta que el benchmark diga lo contrario.

## Default para empezar (Propuesto)

Para que la card del renderer ([plan](../plan.md), Fase 1) no espere al benchmark:

- **[PROPUESTA] Puerto de rasterizado:** `rasterize(svg: string, w: number, h: number) → Uint8Array` (RGBA, `w × h × 4` bytes). El renderer sólo conoce este puerto; la raíz de composición inyecta la implementación.
- **[PROPUESTA] Implementación por defecto:** `@resvg/resvg-js`. El benchmark puede reemplazarla por otra de la tabla de abajo sin tocar el renderer ni los widgets.
- **[PROPUESTA] Codificar PNG con `fast-png`** (JavaScript puro, sin módulo nativo ni APIs de Node: corre también en el navegador, donde vive la entrada pura de `display`) para el perfil de archivo, `pnpm render`, `pnpm preview` y las golden images.

## Lo que decide el benchmark

**Rasterizador SVG → bitmap:**

| Opción | A favor | En contra |
|---|---|---|
| `@resvg/resvg-js` (nativo) | Rápido; publica binario `linux-arm-gnueabihf` | Sin release desde 2.6.2 (marzo 2024): riesgo de mantenimiento |
| `@resvg/resvg-wasm` | Mismo motor, sin binario nativo | Más lento |
| `sharp` (libvips) | Mantenido, prebuild ARM, también compone y codifica PNG | Dependencia más grande |

**Respaldo** si Satori no rinde: Chromium headless con el mismo JSX.

**Caché de tiles por hash:** sólo si el benchmark muestra que re-renderizar todos los tiles en cada refresh es caro. La clave incluiría widget, versión, config, `SlotState` de cada slot, bytes de las imágenes, tamaño, tema, fuentes, `ctx` y versiones de SDK/renderer.

**Proceso aparte (worker):** sólo si el render bloquea la API de forma notable.

## Criterio

Benchmark **al final de la Fase 1** (card de benchmark del [plan](../plan.md)), en la Pi 2 real con Node 22, con el dashboard de ejemplo. Compara `@resvg/resvg-js`, `@resvg/resvg-wasm` y `sharp` detrás del mismo puerto `rasterize`. Mide tiempo por tile y por frame completo en frío (arranque y cambio de dashboard), pico de RAM, y latencia de la API durante el render.

**[PROPUESTA] Umbrales:** menos de **10 s por frame completo** y **sin swap**. Se elige la opción más simple que los cumpla. Los confirma tano.
