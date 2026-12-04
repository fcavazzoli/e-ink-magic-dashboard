# ADR-0009 — Formato E6 y driver del HAT (E)

- **Estado:** Propuesto (el formato se conoce por el código del driver oficial). Pendiente sólo la validación en el panel real (Fase 0)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §2.2, §9.1, §18.8; INV-008, INV-015; [revisión](../review-2026-12-04.md) F2, F4, F5, F8

## Contexto

El RFP prohíbe inventar el encoding: primero reproducir el demo oficial. La revisión leyó el driver oficial (`epd7in3e.py` y `epdconfig.py` en `waveshareteam/e-Paper`).

## Lo que dice el driver oficial

| Tema | Valor |
|---|---|
| Buffer | 800×480, **4 bits por píxel**, 2 píxeles por byte (nibble alto primero) = **192.000 bytes** |
| Índices de color | 0 negro, 1 blanco, 2 amarillo, 3 rojo, 5 azul, 6 verde. El 4 no se usa. "Clear" = `0x11` |
| Paleta del demo | RGB ideal (255,0,0, etc.), no los colores reales del panel |
| Cuantización del demo | PIL `quantize` (Floyd–Steinberg por defecto) |
| SPI | modo 0, 4 MHz, CS = CE0 del kernel |
| BUSY | activo en bajo, el demo lo consulta **sin timeout** |
| Secuencia de refresh | `0x04` power on → `0x12` refresh → `0x02` power off |
| Sleep | `0x07 0xA5`, esperar 2 s, cortar `PWR` |
| Pines | RST 17, DC 25, BUSY 24, **PWR 18**, CS 8 (CE0); SPI activo también reserva CE1 (GPIO 7) |
| "24 bits" de la wiki | Sólo se refiere al BMP de entrada del demo |

## Decisión

1. **Separar paleta de encoding** ([ADR-0012](0012-display-profile.md)): el renderer produce un frame de **índices** de paleta; el encoder sólo empaqueta índices a nibbles. El test de aceptación del encoder es **índices → bytes** contra el empaquetado del driver, no imagen → bytes (el dithering de PIL no se puede igualar byte a byte).
2. **Dos paletas:** `nominalRgb` (la del driver) e índice para el encoder; `measuredRgb` (colores reales del panel, medidos en Fase 0) para elegir el color más cercano, difundir error y mostrar la preview.
3. **Driver en Node**, portando la secuencia de init/refresh/sleep (~100 líneas) con `spi-device` y libgpiod ([ADR-0008](0008-botonera-y-reset.md)). Diferencias obligatorias con el demo: **timeout en BUSY**, `sleep()` y corte de `PWR` en `finally`. El buffer de 192 KB se envía **en chunks** (spidev tiene `bufsiz` 4096 por defecto) o se sube `spidev.bufsiz` en `cmdline.txt`.
4. **Respaldo:** si el driver en Node falla en Fase 3, llamar al driver Python oficial como proceso hijo con el buffer ya empaquetado.
5. No existe un driver Node mantenido para 7in3e (el único paquete npm encontrado envuelve el de Python).

## Fase 0

1. Habilitar SPI y correr el demo oficial sin cambios. Medir el tiempo real de refresh.
2. Mostrar una imagen con 6 franjas, una por color, y **medir los colores reales** (foto con balance de blancos fijo o colorímetro). Guardar `measuredRgb`.
3. Guardar como fixture un buffer de índices conocido y los bytes empaquetados por el driver.

## Preguntas abiertas

- Licencia del demo de Waveshare, para saber si se puede copiar la secuencia o hay que reescribirla.
- Revisión de la placa (la actual es universal 3,3 V / 5 V; verificar antes de energizar).
