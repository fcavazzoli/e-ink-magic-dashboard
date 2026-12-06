# ADR-0016 — Fonts, emoji and theme values

- **Status:** Proposed
- **Date:** 2026-12-04
- **Related:** RFP §8.4, §9.1, §18.14; [ADR-0003](0003-render-engine-and-process.md), [ADR-0009](0009-e6-format-hat-e.md), [ADR-0011](0011-widgets-and-providers-as-plugins.md), [ADR-0012](0012-display-profile.md), [ADR-0015](0015-types-package-and-dependencies.md); [architecture §5](../architecture.md#5-core-contracts)

> **Note (2026-12-06): no LCD in the MVP.** The HDMI LCD MVP is dropped ([ADR-0020](0020-e-ink-hat-e-is-the-mvp-display.md)). The values for free RGB below apply to the file profile only. The open question about the LCD colors is not necessary for the MVP. The text below stays as a record.

## Context

Satori does not use system fonts. Each glyph must come from a loaded font, and a missing glyph shows as an empty square. The render must work offline, so it also cannot download emoji from a CDN. The editor draws the widgets in the DOM with the same fonts, so that they look the same as on the display ([ADR-0011](0011-widgets-and-providers-as-plugins.md), Decision 2).

The RFP keeps the policy for themes and fonts pending (§18.14). For Phase 1 to draw the `price` widget, a specific font and values for the 7 `Theme` tokens in each profile are necessary. This ADR proposes a reversible default. The initial widget catalog is still pending.

## Decision

### Fonts

- **[PROPOSED] One single OFL family: Inter.** It is easy to read at small sizes, it has tabular figures for prices, and it has the SIL Open Font License 1.1.
- **[PROPOSED] Weights:** 400 (regular) and 700 (bold). No other weights until a widget needs them.
- **[PROPOSED] Subset** with this character list: Basic Latin (U+0020–U+007E), Latin-1 Supplement (U+00A0–U+00FF), Latin Extended-A (U+0100–U+017F) and the symbols that the widgets use: `₿ ° ▲ ▼ · …`. The build makes the subset with `subset-font` (npm) or `pyftsubset` from fonttools. The character list is kept with the fonts. To add a symbol, add it to the list and generate the subset again.
- **Location:** `packages/fonts` (`@magicdashboard/fonts`, [ADR-0015](0015-types-package-and-dependencies.md)) stores the files that are already subset and their metadata (`FontId`, family, weight, style, path). It has no runtime code. The renderer (Satori) and the editor (`@font-face`) use it.
- **Licenses:** each font has its license file (OFL) next to it. The CI license check fails if a license file is missing.
- The `Theme` chooses the font for each role: `fonts.body` and `fonts.display` (ids from `packages/fonts`).

### Emoji

**Postponed** (design review, 2026-12-04): we add the set when a widget needs emoji ([plan](../plan.md), Postponed). Until then, the kit treats an emoji as a missing glyph. When we add it, the default is:

- **[PROPOSED]** A small set of SVG emoji, packed in `packages/fonts`: a subset of **Twemoji** (CC-BY 4.0), with the attribution that the license requires in the license file of the set and in the README of the package.
- The set includes only the emoji that a widget uses. The kit reports an emoji that is not in the set the same as a missing glyph.

### Theme shape

Defined in [architecture §5](../architecture.md#5-core-contracts) (`packages/types`):

```ts
export const themeTokens = ['fg', 'bg', 'muted', 'positive', 'negative', 'accent', 'warning'] as const;
export type ThemeToken = (typeof themeTokens)[number];
export type Theme = {
  colors: Record<ThemeToken, `#${string}`>;
  fonts: { body: FontId; display: FontId };
};
```

The colors use the `#rrggbb` format. The widgets use only tokens. Each `DisplayProfile` has its own theme ([ADR-0012](0012-display-profile.md)).

### Token values

**[PROPOSED]** All values in this section are reversible defaults.

**File and LCD profiles** (free RGB):

| Token | Color |
|---|---|
| `fg` | `#111111` |
| `bg` | `#ffffff` |
| `muted` | `#6b6b6b` |
| `positive` | `#1a7f37` |
| `negative` | `#cf222e` |
| `accent` | `#0969da` |
| `warning` | `#bf8700` |

**HAT (E) profile**: each token is a color of the **nominal Spectra 6 palette** of the driver ([ADR-0009](0009-e6-format-hat-e.md)). Thus, the text and backgrounds of the theme fall exactly on a palette color and do not blur. Only the images go through dithering.

| Token | Palette color | Nominal |
|---|---|---|
| `fg` | black | `#000000` |
| `bg` | white | `#ffffff` |
| `muted` | black | `#000000` |
| `positive` | green | `#00ff00` |
| `negative` | red | `#ff0000` |
| `accent` | blue | `#0000ff` |
| `warning` | yellow | `#ffff00` |

- `muted` is black on the HAT (E) because the palette has no gray. A gray would go through dithering, and small text would not be legible. The widgets show "secondary" with size or weight, not only with color.
- The nominal values are the driver values. Phase 0 (card 0.5) measures the real colors of the panel (`measuredRgb`). The system uses them to choose the nearest color, diffuse the error and show the preview. They do not change the tokens.

### Dithering of the HAT (E) profile

**[PROPOSED]** The `toPalette` of the HAT (E) ([ADR-0012](0012-display-profile.md)) works in two steps:

1. **Direct mapping:** a pixel at a distance ≤ **24** (Euclidean in 8-bit RGB) from the `nominalRgb` of a palette color maps directly to that index, with no error diffusion. The comparison uses `nominalRgb`, not `measuredRgb`, because the theme tokens are nominal colors. Thus, the text and backgrounds of the theme never blur, also if the measured colors are different. The threshold 24 covers the light anti-aliasing at the edge of text, but does not capture gradients.
2. **Diffusion:** the other pixels (images, gradients) go through Floyd–Steinberg in **linear RGB** (converted from sRGB before diffusion). The nearest color is chosen by `measuredRgb` (equal to `nominalRgb` until card 0.5). The error of a pixel that maps directly is not diffused.

## Consequences

- The fonts and themes card of the [plan](../plan.md) can start before RFP §18.14 is decided.
- The `plugin-testing` kit can verify glyphs and colors against a closed set: the fonts of `packages/fonts` and the 7 theme tokens of the profile.
- A change of family or of token values moves pixels: regenerate the golden images in a separate PR.

## Open questions

- Confirm Inter or choose a different OFL family (tano).
- Confirm the subset tool (`subset-font` or `pyftsubset`).
- Adjust the direct mapping threshold 24 after we see the real panel (Phase 0).
- Confirm Twemoji or choose a different set with a compatible license, when a widget needs emoji.
- Adjust `fg`, `muted` and the LCD colors after we see the real panel and LCD in Phase 0.
- Initial widget catalog (the remaining part of RFP §18.14): still pending, for Phase 2.
