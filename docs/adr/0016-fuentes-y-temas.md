# ADR-0016 — Fuentes, emoji y valores de los temas

- **Estado:** Propuesto
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §8.4, §9.1, §18.14; [ADR-0003](0003-motor-y-proceso-de-render.md), [ADR-0009](0009-formato-e6-hat-e.md), [ADR-0011](0011-widgets-y-providers-como-plugins.md), [ADR-0012](0012-display-profile.md), [ADR-0015](0015-paquete-types-y-dependencias.md); [architecture §5](../architecture.md#5-contratos-centrales)

## Contexto

Satori no usa fuentes del sistema: cada glifo tiene que venir de una fuente cargada, y un glifo que falta sale como un cuadrado vacío. El render tiene que funcionar offline, así que tampoco puede bajar emoji de un CDN. El editor dibuja los widgets en el DOM con las mismas fuentes para que se vean igual que en la pantalla ([ADR-0011](0011-widgets-y-providers-como-plugins.md), Decisión 2).

El RFP deja pendiente la política de temas y tipografías (§18.14). Para que la Fase 1 pueda dibujar el widget `price` hacen falta una fuente concreta y valores para los 7 tokens del `Theme` en cada perfil. Este ADR propone un default reversible; el catálogo inicial de widgets sigue pendiente.

## Decisión

### Fuentes

- **[PROPUESTA] Una sola familia OFL: Inter.** Tiene buena legibilidad en tamaños chicos, cifras tabulares para precios y licencia SIL Open Font License 1.1.
- **[PROPUESTA] Pesos:** 400 (regular) y 700 (bold). Nada más hasta que un widget lo necesite.
- **[PROPUESTA] Subset** con esta lista de caracteres: Basic Latin (U+0020–U+007E), Latin-1 Supplement (U+00A0–U+00FF), Latin Extended-A (U+0100–U+017F) y los símbolos que usan los widgets: `₿ ° ▲ ▼ · …`. El subset se arma al construir, con `subset-font` (npm) o `pyftsubset` de fonttools. La lista de caracteres vive junto a las fuentes; agregar un símbolo es agregarlo a la lista y regenerar.
- **Dónde:** `packages/fonts` (`@magicdashboard/fonts`, [ADR-0015](0015-paquete-types-y-dependencias.md)) guarda los archivos ya recortados y su metadata (`FontId`, familia, peso, estilo, ruta). No tiene código de runtime: lo usan el renderer (Satori) y el editor (`@font-face`).
- **Licencias:** cada fuente lleva su archivo de licencia (OFL) al lado. El chequeo de licencias de CI falla si falta.
- El `Theme` elige qué fuente usa cada rol: `fonts.body` y `fonts.display` (ids de `packages/fonts`).

### Emoji

**Postergado** (revisión de diseño, 2026-12-04): el set se agrega cuando un widget necesite emoji ([plan](../plan.md), Postergado). Hasta entonces, un emoji es un glifo faltante para el kit. Cuando se agregue, el default es:

- **[PROPUESTA]** Un set chico de emoji en SVG, empaquetado en `packages/fonts`: un subset de **Twemoji** (CC-BY 4.0), con la atribución que pide la licencia en el archivo de licencia del set y en el README del paquete.
- Sólo se incluyen los emoji que usa algún widget. Uno que no está en el set se reporta igual que un glifo faltante.

### Forma del tema

Definida en [architecture §5](../architecture.md#5-contratos-centrales) (`packages/types`):

```ts
export const themeTokens = ['fg', 'bg', 'muted', 'positive', 'negative', 'accent', 'warning'] as const;
export type ThemeToken = (typeof themeTokens)[number];
export type Theme = {
  colors: Record<ThemeToken, `#${string}`>;
  fonts: { body: FontId; display: FontId };
};
```

Los colores van como `#rrggbb`. Los widgets usan sólo tokens; cada `DisplayProfile` trae su tema ([ADR-0012](0012-display-profile.md)).

### Valores de los tokens

**[PROPUESTA]** Todos los valores de esta sección son defaults reversibles.

**Perfiles de archivo y LCD** (RGB libre):

| Token | Color |
|---|---|
| `fg` | `#111111` |
| `bg` | `#ffffff` |
| `muted` | `#6b6b6b` |
| `positive` | `#1a7f37` |
| `negative` | `#cf222e` |
| `accent` | `#0969da` |
| `warning` | `#bf8700` |

**Perfil HAT (E)**: cada token es un color de la **paleta nominal Spectra 6** del driver ([ADR-0009](0009-formato-e6-hat-e.md)). Así el texto y los fondos del tema caen justo en un color de la paleta y no se difuminan; sólo las imágenes pasan por dithering.

| Token | Color de la paleta | Nominal |
|---|---|---|
| `fg` | negro | `#000000` |
| `bg` | blanco | `#ffffff` |
| `muted` | negro | `#000000` |
| `positive` | verde | `#00ff00` |
| `negative` | rojo | `#ff0000` |
| `accent` | azul | `#0000ff` |
| `warning` | amarillo | `#ffff00` |

- `muted` es negro en el HAT (E) porque la paleta no tiene gris: un gris saldría con dithering y el texto chico quedaría ilegible. Los widgets marcan "secundario" con tamaño o peso, no sólo con color.
- Los valores nominales son los del driver. Los colores reales del panel (`measuredRgb`) se miden en Fase 0 (card 0.5) y se usan para elegir el color más cercano, difundir el error y mostrar la preview; no cambian los tokens.

### Dithering del perfil HAT (E)

**[PROPUESTA]** El `toPalette` del HAT (E) ([ADR-0012](0012-display-profile.md)) trabaja en dos pasos:

1. **Mapeo directo:** un píxel a distancia ≤ **24** (euclídea en RGB de 8 bits) del `nominalRgb` de un color de la paleta se mapea directo a ese índice, sin difundir error. Se compara con `nominalRgb`, no con `measuredRgb`, porque los tokens del tema son colores nominales: así el texto y los fondos del tema nunca se difuminan, aunque los colores medidos sean distintos. El umbral 24 cubre el anti-aliasing leve del borde del texto sin capturar los degradés.
2. **Difusión:** el resto de los píxeles (imágenes, degradés) pasa por Floyd–Steinberg en **RGB lineal** (se convierte desde sRGB antes de difundir), eligiendo el color más cercano por `measuredRgb` (igual a `nominalRgb` hasta la card 0.5). El error de un píxel mapeado directo no se difunde.

## Consecuencias

- La card de fuentes y temas del [plan](../plan.md) puede empezar sin esperar el §18.14 del RFP.
- El kit de `plugin-testing` puede verificar glifos y colores contra un conjunto cerrado: las fuentes de `packages/fonts` y los 7 tokens del tema del perfil.
- Cambiar de familia o de valores de tokens mueve píxeles: regenera las golden images en un PR propio.

## Preguntas abiertas

- Confirmar Inter o elegir otra familia OFL (tano).
- Confirmar la herramienta de subset (`subset-font` o `pyftsubset`).
- Ajustar el umbral 24 del mapeo directo después de ver el panel real (Fase 0).
- Confirmar Twemoji o elegir otro set con licencia compatible, cuando un widget necesite emoji.
- Ajustar `fg`, `muted` y los colores del LCD después de ver el panel y el LCD reales en Fase 0.
- Catálogo inicial de widgets (resto del RFP §18.14): sigue pendiente, para Fase 2.
