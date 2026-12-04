# ADR-0009 — Formato E6 y driver del HAT (E)

- **Estado:** Propuesto (el formato se conoce por el código del driver oficial). Pendiente sólo la validación en el panel real (Fase 0: formato, tiempo de refresh, colores y `spi-device`)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §2.2, §9.1, §18.8; INV-008, INV-015; [ADR-0012](0012-display-profile.md), [ADR-0017](0017-preparar-refresh-parcial.md); [pinout](../hardware/pinout.md); [revisión](../review-2026-12-04.md) F2, F4, F5, F8

## Contexto

El RFP prohíbe inventar el encoding: primero reproducir el demo oficial. La revisión leyó el driver oficial (`epd7in3e.py` y `epdconfig.py` en `waveshareteam/e-Paper`).

## Lo que dice el driver oficial

| Tema | Valor |
|---|---|
| Buffer | 800×480, **4 bits por píxel**, 2 píxeles por byte (nibble alto primero) = **192.000 bytes** |
| Índices de color | 0 negro, 1 blanco, 2 amarillo, 3 rojo, 5 azul, 6 verde. El 4 no se usa. "Clear" = `0x11` |
| Paleta del demo | RGB ideal (255,0,0, etc.), no los colores reales del panel |
| Cuantización del demo | PIL `quantize` (Floyd–Steinberg por defecto) |
| SPI | modo 0, 4 MHz, CS = CE0 del kernel (confirmado en `epdconfig.py`) |
| BUSY | activo en bajo, el demo lo consulta **sin timeout** |
| Secuencia de refresh | `0x04` power on → `0x12` refresh → `0x02` power off |
| Sleep | `0x07 0xA5`, esperar 2 s, cortar `PWR` |
| Pines | RST 17, DC 25, CS 8 (CE0), BUSY 24, **PWR 18**, confirmados contra `epdconfig.py`; SPI activo también reserva CE1 (GPIO 7). Lista completa: [pinout](../hardware/pinout.md) |
| Tiempo de refresh | Las fuentes no coinciden: 12 s (página del producto), ~25 s (wiki), ~19–20 s medidos por un usuario en el foro de Core Electronics. **Se mide en Fase 0** |
| Refresh parcial | El driver oficial no lo implementa. El comando de ventana `0x83` existe en el panel hermano, sin probar en el HAT (E): ver [ADR-0017](0017-preparar-refresh-parcial.md) |
| "24 bits" de la wiki | Sólo se refiere al BMP de entrada del demo |

## Decisión

1. **Separar paleta de encoding** ([ADR-0012](0012-display-profile.md)): el renderer produce un `Frame` RGB; `profile.toPalette` lo cuantiza (con dithering) a un `IndexedFrame` de **índices** de paleta; el encoder (`profile.encode`) sólo empaqueta índices a nibbles. El test de aceptación del encoder es **índices → bytes** contra el empaquetado del driver, no imagen → bytes (el dithering de PIL no se puede igualar byte a byte).
2. **Dos paletas:** `nominalRgb` (la del driver) e índice para el encoder; `measuredRgb` (colores reales del panel, medidos en Fase 0) para elegir el color más cercano, difundir error y mostrar la preview.
3. **Driver en Node**, portando la secuencia de init/refresh/sleep (~100 líneas) detrás de los puertos `SpiPort` y `GpioPort` de `display/adapters` ([ADR-0012](0012-display-profile.md)). Para SPI, `spi-device`: su última versión es de 2021, no tiene mantenimiento y no está probado en Node 22, así que **se verifica en Fase 0** (card 0.8) antes de depender de él. **`GpioPort` del panel [PROPUESTA]:** sin binding nativo, con las herramientas de libgpiod v2 como procesos hijos con argumentos fijos ([ADR-0008](0008-botonera-y-reset.md)): un `gpioset --interactive` de larga vida es dueño de RST, DC y PWR y recibe los cambios por stdin; BUSY se espera con `gpiomon` (flanco de subida) y un timeout en Node. DC cambia por cada comando, pero son unas decenas de cambios por refresh: el costo del pipe no importa frente a un refresh de segundos. Se verifica en la card 0.8; si no alcanza, el respaldo Python del punto 4. Diferencias obligatorias con el demo: **timeout en BUSY**, `sleep()` y corte de `PWR` en `finally`.
   - **Espera de BUSY sin perder el flanco [PROPUESTA]:** el adaptador arranca `gpiomon` **antes** de mandar el comando de refresh (`0x12`), y apenas está escuchando lee el nivel actual con `gpioget`. Un BUSY alto cuenta como "terminó" **sólo después de haberlo visto bajo** (por `gpiomon` o por `gpioget`) desde el comando: así un BUSY todavía en reposo antes de que el panel empiece no se toma por un refresh terminado (lo que haría cortar `PWR` en medio del refresh). Si ya se lo vio bajo y la lectura da alto, no se espera un flanco que ya pasó; si no, se espera el flanco de subida de `gpiomon` con timeout. La secuencia exacta se fija en la card 0.8. La card 0.8 verifica que libgpiod v2 deja leer con `gpioget` una línea que `gpiomon` tiene pedida; si responde "ocupado", el respaldo es un `gpiomon` de larga vida en ambos flancos con el nivel llevado en Node (nivel inicial leído con `gpioget` antes de arrancarlo).
   - **`sleep()` siempre corta `PWR`**, aunque el comando de sleep (`0x07 0xA5`) falle o BUSY no responda; sólo rechaza si tampoco pudo cortar `PWR`. Es el contrato de `DisplayAdapter.sleep()` de [ADR-0012](0012-display-profile.md) y el coordinador cuenta con él ([ADR-0005](0005-coordinador-de-refresh.md)). El buffer de 192 KB se envía **en chunks** (spidev tiene `bufsiz` 4096 por defecto) o se sube `spidev.bufsiz` en `cmdline.txt`.
4. **Respaldo:** si `spi-device` no funciona en Fase 0 o el driver en Node falla en Fase 3, llamar al driver Python oficial como proceso hijo con el buffer ya empaquetado.
5. No existe un driver Node mantenido para 7in3e (el único paquete npm encontrado envuelve el de Python).
6. **El tiempo de refresh no se fija en el código.** El adaptador espera BUSY con timeout; el timeout y cualquier estimación salen de la medición de Fase 0. Los 25 s fijos sólo existen en el **simulador de desarrollo** (perfil LCD con simulación, RFP §9.4).

## Fase 0

1. Habilitar SPI y correr el demo oficial sin cambios. Medir el tiempo real de refresh (varias corridas, con la temperatura ambiente anotada).
2. Probar `spi-device` en Node 22 armhf: compila en el contenedor de CI, carga en la Pi y envía el buffer de 192 KB en chunks (card 0.8).
3. Mostrar una imagen con 6 franjas, una por color, y **medir los colores reales** (foto con balance de blancos fijo o colorímetro). Guardar `measuredRgb`.
4. Guardar como fixture un buffer de índices conocido y los bytes empaquetados por el driver (`getbuffer` con una imagen de sólo colores de la paleta nominal), en `packages/display/src/hat-e/__fixtures__/` **[PROPUESTA]**. `measuredRgb` va en `packages/display/src/hat-e/measured.json` **[PROPUESTA]**.

## Preguntas abiertas

- Licencia del demo de Waveshare, para saber si se puede copiar la secuencia o hay que reescribirla.
- Revisión de la placa (la actual es universal 3,3 V / 5 V; verificar antes de energizar).
- ¿Alcanza `gpioset --interactive` + `gpiomon` para RST, DC, PWR y BUSY, y se puede leer BUSY con `gpioget` mientras `gpiomon` lo tiene pedido? Lo responde la card 0.8; si no, el `gpiomon` de larga vida del punto 3 o el respaldo Python del punto 4.
