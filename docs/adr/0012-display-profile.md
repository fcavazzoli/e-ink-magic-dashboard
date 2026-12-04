# ADR-0012 — DisplayProfile: familias compatibles por pantalla

- **Estado:** Aceptado (tano, 2026-12-04). Propuesto: capacidades y diffBounds (ADR-0017)
- **Revisado:** 2026-12-04: perfil genérico, entrada pura separada de los adaptadores, `present` con objeto de pedido
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §2.3, §9, §12.3, §15.2.10; INV-004, INV-005, INV-008, INV-015; [revisión de patrones](../design-patterns.md) C4, C5; [revisión](../review-2026-12-04.md) F4, F5; [ADR-0005](0005-coordinador-de-refresh.md), [ADR-0009](0009-formato-e6-hat-e.md), [ADR-0015](0015-paquete-types-y-dependencias.md), [ADR-0017](0017-preparar-refresh-parcial.md)

## Contexto

Cada pantalla necesita varias piezas que **tienen que coincidir**:

| Pieza | Archivo PNG | LCD 7" | HAT (E) |
|---|---|---|---|
| Adaptador (init, present, sleep) | escribir archivo | escribir en `/dev/fb0` | SPI + BUSY + sleep + PWR |
| Paleta | RGB libre | RGB libre | 6 colores (índices + RGB nominal + RGB medido) |
| Dithering | ninguno | ninguno | difusión de error sólo en píxeles que no son de paleta |
| Encoding | PNG | formato del framebuffer (RGB565/XRGB8888) | 4 bits por píxel ([ADR-0009](0009-formato-e6-hat-e.md)) |
| Política de refresh | sin cooldown | sin cooldown | 180 s mínimo, mantenimiento 24 h |
| Tema por defecto | tokens RGB | tokens RGB | tokens = colores de paleta |

En [ADR-0002](0002-estructura-de-paquetes.md) (reemplazado) estas piezas vivían en paquetes distintos y nada impedía combinarlas mal (por ejemplo, refrescar el e-paper cada segundo).

## Decisión

Patrón Abstract Factory en forma liviana: cada pantalla exporta su **perfil** (la familia de piezas puras que tienen que coincidir) y, aparte, una función que crea su **adaptador**.

- `packages/display` tiene dos entradas:
  - **`.`** (pura, sirve en el navegador): tipos `DisplayProfile`, `DisplayAdapter`, `PresentRequest`, paletas, `toPalette`, temas, políticas, `diffBounds` y los perfiles `fileProfile`, `lcdProfile` y `hatE`.
  - **`./adapters`** (sólo servidor): adaptadores de archivo, `/dev/fb0` y SPI, y `hatEDevice(deps)`, que junta perfil y adaptador en un `DisplayDevice`.
- El perfil es **genérico** en el tipo de frame que produce: `DisplayProfile<Frame>` para archivo y LCD (RGB libre), `DisplayProfile<IndexedFrame>` para HAT E. Así `encode` recibe exactamente lo que produjo `toPalette` y el compilador lo verifica. El coordinador también es genérico (`createCoordinator<F>(device: DisplayDevice<F>)`).
- Los tipos de frame (`Frame`, `IndexedFrame`, `PaletteEntry`, `Rect`) y `Theme` están en `@magicdashboard/types` ([ADR-0015](0015-paquete-types-y-dependencias.md)).

Este bloque compila con `tsc --strict` junto con [architecture §5](../architecture.md#5-contratos-centrales) (verificado 2026-12-04):

```ts
// packages/display — entrada "." (pura, sirve en el navegador) y "./adapters" (sólo servidor)
import type { DisplayCapabilities, Frame, IndexedFrame, PaletteEntry, PresentRequest, Rect, RefreshPolicy, Theme } from './types';

export interface DisplayAdapter {
  initialize(): Promise<void>;                 // abre puertos (SPI, GPIO, archivo); no toca el panel
  present(req: PresentRequest): Promise<void>; // init del panel + transferencia + espera de BUSY con timeout
  sleep(): Promise<void>;                      // deep sleep y SIEMPRE corta PWR, aunque el comando de sleep falle;
                                               // sólo rechaza si no pudo cortar PWR. Válido aunque nunca se haya presentado.
  dispose(): Promise<void>;                    // cierra puertos
}

export type DisplayProfile<F extends Frame | IndexedFrame> = {
  readonly id: string;                         // 'file', 'lcd', 'hat-e', ...; agregar una pantalla es agregar un perfil
  readonly palette?: readonly PaletteEntry[];  // ausente = RGB libre
  readonly toPalette: (frame: Frame) => F;      // cuantizar + dithering (Strategy)
  readonly encode: (frame: F) => Uint8Array;    // formato nativo; lo usa sólo quien presenta
  readonly refreshPolicy: RefreshPolicy;
  readonly capabilities: DisplayCapabilities;
  readonly theme: Theme;
};

// Lo que recibe el coordinador: perfil puro + adaptador (sólo el coordinador tiene el adaptador)
export type DisplayDevice<F extends Frame | IndexedFrame> = { profile: DisplayProfile<F>; adapter: DisplayAdapter };

// Diferencia entre dos frames del mismo tipo: null = iguales. Hoy decide "no cambió nada"; mañana da la ventana parcial.
export const diffBounds = <F extends Frame | IndexedFrame>(prev: F, next: F): Rect | null => {
  const bpp = next.kind === 'rgb' ? 3 : 1;
  const a = prev.kind === 'rgb' ? prev.pixels : prev.indices;
  const b = next.kind === 'rgb' ? next.pixels : next.indices;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let i = 0; i < b.length; i++) {
    if (a[i] === b[i]) continue;
    const p = Math.floor(i / bpp), x = p % next.width, y = Math.floor(p / next.width);
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
};

declare const SPECTRA6: readonly PaletteEntry[];
declare const spectra6Theme: Theme;
declare const fileTheme: Theme;
declare const ditherToPalette: (f: Frame, p: readonly PaletteEntry[], o: { diffuseOnlyOffPalette: boolean }) => IndexedFrame;
declare const packNibbles: (f: IndexedFrame) => Uint8Array;
declare const encodePng: (f: Frame) => Uint8Array;   // fast-png (JS puro, también corre en el navegador)

export const hatE: DisplayProfile<IndexedFrame> = {
  id: 'hat-e',
  palette: SPECTRA6,
  toPalette: (frame) => ditherToPalette(frame, SPECTRA6, { diffuseOnlyOffPalette: true }),
  encode: packNibbles,                                    // Fase 1 (puro); se valida contra el fixture de Fase 0 en Fase 3
  refreshPolicy: { minIntervalMs: 180_000, maintenanceEveryMs: 24 * 3_600_000, maxPartialsBeforeFull: 0 },
  capabilities: { partial: false },
  theme: spectra6Theme,
};

export const fileProfile: DisplayProfile<Frame> = {
  id: 'file',
  toPalette: (frame) => frame,
  encode: encodePng,
  refreshPolicy: { minIntervalMs: 0, maxPartialsBeforeFull: 0 },
  capabilities: { partial: false },
  theme: fileTheme,
};

// "./adapters" (sólo servidor)
export type SpiPort = { transfer(bytes: Uint8Array): Promise<void> };
export type GpioPort = { write(line: number, value: 0 | 1): Promise<void>; waitFor(line: number, value: 0 | 1, timeoutMs: number): Promise<void> };
declare const createHatEAdapter: (deps: { spi: SpiPort; gpio: GpioPort }) => DisplayAdapter;
export const hatEDevice = (deps: { spi: SpiPort; gpio: GpioPort }): DisplayDevice<IndexedFrame> => ({
  profile: hatE, adapter: createHatEAdapter(deps),
});
```

- **`toPalette` y `encode` separados.** La preview del editor usa `toPalette` y convierte los índices a `measuredRgb`, así ve lo más parecido al panel real. Sólo el coordinador usa `encode`, para armar el `PresentRequest` del adaptador.
- **Sólo el coordinador tiene el adaptador** (INV-015). Las partes puras del perfil las puede usar cualquiera: el editor, el endpoint de preview (`?profile=hat-e` sólo cuantiza, nunca presenta) y `pnpm render`.
- **`sleep()` siempre corta PWR**, aunque el comando de sleep falle; sólo rechaza si tampoco pudo cortarlo. Por eso el coordinador no tiene un efecto aparte para cortar PWR. `initialize()` sólo abre puertos y no toca el panel; `present()` hace el init del panel.
- **Tipos compartidos con `core`:** `RefreshPolicy`, `PresentRequest` y `DisplayCapabilities` están en `@magicdashboard/types`, así el coordinador (en `core`) los usa sin depender de `display`.
- **`present` recibe un objeto** (`{ mode: 'full', bytes }`) y el perfil declara `capabilities` (`{ partial: false }`). Agregar refresh parcial después es aditivo ([ADR-0017](0017-preparar-refresh-parcial.md)).
- **Dithering:** los píxeles que ya son (o casi son) un color de paleta se mapean directo, sin difundir error. Sólo las imágenes (logos, fotos) y degradés difunden. Así el texto anti-aliasado no se llena de puntos de color. El algoritmo es una Strategy intercambiable.
- **Tema:** `Theme` expone tokens semánticos (`fg`, `bg`, `muted`, `positive`, `negative`, `accent`, `warning`) que cada perfil mapea a sus colores. En HAT E todos los tokens son colores de paleta, y el kit de tests de widgets lo verifica.
- **LCD:** `encode` produce RGB888 compacto; el **adaptador** lo convierte al formato del framebuffer y lo escribe directo en `/dev/fb0` (emulación fbdev sobre KMS, sin X ni Chromium), leyendo bpp y stride de `/sys/class/graphics/fb0/`. Apaga cursor y blanking de la consola. Si la resolución del LCD no es 800×480, hace letterbox. En LCD y archivo, `sleep()` no hace nada: la imagen queda en pantalla **[PROPUESTA]**.
- **Simulación en desarrollo:** la raíz de composición puede usar `fileProfile` con una `refreshPolicy` de 180 s detrás de un flag explícito, para simular el panel. Es la única mezcla permitida ([ADR-0005](0005-coordinador-de-refresh.md)). Depende del modelo de LCD (RFP §18.2, Fase 0).
- La raíz de composición del servidor elige **un** `DisplayDevice` según la configuración y lo inyecta en el coordinador.
- Las **partes puras del perfil HAT E existen desde Fase 1**: `refreshPolicy` (para testear el coordinador con las restricciones reales), paleta nominal, tema y `toPalette` (para la preview cuantizada del editor). `packNibbles` (el `encode`) también es puro y está desde Fase 1; en Fase 3 se valida contra el fixture de bytes del driver (card 0.6) y llega el adaptador SPI.

## Consecuencias

- Agregar una pantalla nueva es agregar un perfil. Dashboards y widgets no cambian (RFP §15.2.10).
- Los tests del coordinador corren con la política HAT E y un adaptador falso.
- `measuredRgb` sale de Fase 0 ([ADR-0009](0009-formato-e6-hat-e.md)). Hasta entonces se usa `nominalRgb` en ambos campos.
