# ADR-0017 — Preparar el refresh parcial sin implementarlo

- **Estado:** Propuesto
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §2.2; INV-007, INV-008; AGENTS.md regla 12; [ADR-0005](0005-coordinador-de-refresh.md), [ADR-0009](0009-formato-e6-hat-e.md), [ADR-0012](0012-display-profile.md)

## Contexto

tano pidió (2026-12-04) diseñar pensando en refresh parcial a futuro. AGENTS.md (regla 12) prohíbe asumir que el HAT (E) lo soporta. Investigación con fuentes primarias (2026-12-04):

| Hallazgo | Fuente | Confianza |
|---|---|---|
| Los drivers oficiales del HAT (E) (`EPD_7in3e.c`, `epd7in3e.py`) sólo hacen refresh completo: 0x04 → 0x12 → 0x02, sin ventana, modo rápido ni LUT. | [waveshareteam/e-Paper](https://github.com/waveshareteam/e-Paper/tree/master/RaspberryPi_JetsonNano) | Alta (código) |
| GxEPD2 implementa una **ventana** (comando 0x83) para el panel hermano GDEP073E01 (mismo init que el HAT E). Usa el mismo comando de refresh: no es más rápido. Exige x y w múltiplos de 4 y acepta un solo rectángulo por refresh. | [GxEPD2](https://github.com/ZinggJM/GxEPD2) `GxEPD2_730c_GDEP073E01.cpp`, `GxEPD2_7C.h` | Alta (código); sin probar en el HAT |
| Un usuario reporta que con refresh parcial en un Spectra 6 de 7.3" el blanco se va a azul con cada parcial. | [Foro de Seeed](https://forum.seeedstudio.com/t/ee04-and-spectra-6-7-3-partial-refresh/295260) | Baja (anécdota) |
| No hay modo rápido de refresh completo conocido para Spectra 6. El refresh completo medido por un usuario es de ~19–20 s. | [Foro de Core Electronics](https://forum.core-electronics.com.au/t/7-3-6-color-epd-refresh-rate-ws-27875/23398) | Media |
| En paneles que sí tienen parcial (B/N 7.5" V2, Inkplate, esphome) se fuerza un refresh completo cada N parciales (10–30). | Drivers de Waveshare, docs de Inkplate, esphome | Alta |

Conclusión: el HAT (E) **no tiene refresh parcial soportado oficialmente**. Hay un comando de ventana sin probar en este panel, con un reporte de deriva de color.

## Decisión

Hoy sólo refresh completo. Lo barato de preparar ahora (casi todo sirve también al refresh completo) se hace; el resto se posterga:

1. **Capacidades del perfil:** `DisplayProfile.capabilities = { partial: false }`. Una forma futura como `{ partial: { alignX: 4, alignW: 4, maxWindows: 1 } }` es aditiva.
2. **`present` recibe un objeto:** `present({ mode: 'full', bytes })`. Agregar `{ mode: 'partial', region, bytes }` no rompe a nadie.
3. **El coordinador guarda el último frame presentado** (el `IndexedFrame` después del dithering) con un flag `valid`. Una falla de `present()` o un timeout de BUSY lo marca inválido: el siguiente refresh es completo.
4. **Los cambios se detectan comparando el frame final, no los tiles.** El dithering se hace una vez sobre el frame compuesto y la difusión de error no es local: un tile que cambia puede alterar píxeles fuera de su caja. Hoy el coordinador decide "no cambió nada" comparando el hash del frame final (evita refreshes inútiles). `diffBounds(prev, next) → Rect | null` (en `display`, puro) queda listo para que el ejecutor dé la ventana del parcial; las cajas de los tiles son sólo una pista.
5. **`refreshPolicy` con valores de sólo-completo:** `maxPartialsBeforeFull: 0` y `minPartialIntervalMs` ausente. La función pura `transition` elige el modo, así la decisión se testea con reloj falso.

Se posterga (sin un segundo consumidor, AGENTS.md):

- unir y alinear rectángulos;
- formas de onda (LUT) y temperatura;
- dividir la región entre los dos controladores del panel de 13.3";
- niveles de energía entre parciales.

## Consecuencias

- Implementar el parcial más adelante es: un adaptador que acepta `mode: 'partial'`, un perfil con `capabilities.partial` y reglas nuevas en `transition`. Contratos, renderer y widgets no cambian.
- Cualquier cambio que relaje el sleep después de cada refresh o los 180 s mínimos necesita su propio ADR.
- Fase 0 suma una prueba **opcional** (card 0.10): el comando 0x83 en el HAT (E) real, respetando 180 s: tiempo, deriva de color después de 1, 3 y 5 parciales, y ghosting. Nada depende de ella.

## Preguntas abiertas

- ¿El comando 0x83 funciona en el HAT (E) y con qué calidad? Lo responde la card 0.10.
- Hoja de datos del controlador (el IC no está identificado con certeza).
