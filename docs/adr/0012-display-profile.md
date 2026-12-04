# ADR-0012 — DisplayProfile: familias compatibles por pantalla

- **Estado:** Aceptado (tano, 2026-12-04, revisión de patrones y revisión de 10 revisores)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §2.3, §9, §12.3, §15.2.10; INV-004, INV-005, INV-008, INV-015; [revisión de patrones](../design-patterns.md) C4, C5; [revisión](../review-2026-12-04.md) F4, F5; [ADR-0005](0005-coordinador-de-refresh.md), [ADR-0009](0009-formato-e6-hat-e.md)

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

Patrón Abstract Factory en forma liviana: cada pantalla exporta una función que crea la **familia completa**.

```ts
// packages/display
type PaletteEntry = { index: number; nominalRgb: Rgb; measuredRgb: Rgb };

interface DisplayProfile {
  readonly id: 'file' | 'lcd' | 'hat-e';
  readonly adapter: DisplayAdapter;                 // initialize, present, sleep, dispose
  readonly palette?: readonly PaletteEntry[];       // ausente = RGB libre
  readonly toPalette: (frame: Frame) => IndexedFrame | Frame;   // cuantizar + dithering (Strategy)
  readonly encode: (frame: IndexedFrame | Frame) => Uint8Array; // formato nativo
  readonly refreshPolicy: { minIntervalMs: number; maintenanceEveryMs?: number };
  readonly theme: Theme;                            // tokens semánticos → colores del perfil
}

export const hatE = (deps: { spi: SpiPort; gpio: GpioPort; clock: Clock }): DisplayProfile => ({
  id: 'hat-e',
  adapter: createHatEAdapter(deps),
  palette: SPECTRA6,                                // measuredRgb se completa en Fase 0
  toPalette: (frame) => ditherToPalette(frame, SPECTRA6, { diffuseOnlyOffPalette: true }),
  encode: packNibbles,
  refreshPolicy: { minIntervalMs: 180_000, maintenanceEveryMs: 24 * 3_600_000 },
  theme: spectra6Theme,
});
```

- **`toPalette` y `encode` separados.** La preview del editor usa `toPalette` y convierte los índices a `measuredRgb`, así ve lo más parecido al panel real. Sólo el adaptador usa `encode`.
- **Dithering:** los píxeles que ya son (o casi son) un color de paleta se mapean directo, sin difundir error. Sólo las imágenes (logos, fotos) y degradés difunden. Así el texto anti-aliasado no se llena de puntos de color. El algoritmo es una Strategy intercambiable.
- **Tema:** `Theme` expone tokens semánticos (`fg`, `bg`, `muted`, `positive`, `negative`, `accent`, `warning`) que cada perfil mapea a sus colores. En HAT E todos los tokens son colores de paleta, y el kit de tests de widgets lo verifica.
- **LCD:** el adaptador escribe el frame directo en `/dev/fb0` (emulación fbdev sobre KMS, sin X ni Chromium), leyendo bpp y stride de `/sys/class/graphics/fb0/`. Apaga cursor y blanking de la consola. Si la resolución del LCD no es 800×480, hace letterbox. Depende del modelo de LCD (RFP §18.2, Fase 0).
- La raíz de composición del servidor elige **un** perfil según la configuración y lo inyecta en el coordinador.
- La **`refreshPolicy` del perfil HAT E existe desde Fase 1** (son constantes) para testear el coordinador con las restricciones reales. El adaptador SPI y el `encode` llegan en Fase 3.

## Consecuencias

- Agregar una pantalla nueva es agregar un perfil. Dashboards y widgets no cambian (RFP §15.2.10).
- Los tests del coordinador corren con la política HAT E y un adaptador falso.
- `measuredRgb` sale de Fase 0 ([ADR-0009](0009-formato-e6-hat-e.md)). Hasta entonces se usa `nominalRgb` en ambos campos.
