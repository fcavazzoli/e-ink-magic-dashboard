# ADR-0009 — Formato E6 y driver del HAT (E)

- **Estado:** Pendiente (se resuelve en Fase 0)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §2.2, §9.1, §18.8; INV-008, INV-015

## Contexto

La wiki de Waveshare menciona un formato de imagen de 24 bits no estándar para el HAT (E). El RFP prohíbe inventar el encoding: primero reproducir el demo oficial.

## Plan

1. En la Pi, habilitar SPI y correr el demo oficial de Waveshare para el 7.3" (E) sin modificaciones. Registrar: versión del demo, lenguaje, tiempo real de refresh, consumo.
2. Leer cómo el demo convierte una imagen a buffer: paleta exacta (RGB de cada uno de los 6 colores), packing de píxeles, orden de bytes, rotación.
3. Escribir en `packages/display` un encoder que, dado un `Frame` rgb888 ya cuantizado, produce **exactamente** los mismos bytes que el demo para la misma imagen. Ese es el test de aceptación (golden bytes).
4. Decidir si el driver SPI se escribe en Node o se llama al driver Python oficial desde un proceso hijo. Default: el que reutilice más del demo oficial con menos código propio.

## Preguntas abiertas

- Versión del demo y licencia, para saber si se puede vendorizar.
- Revisión de la placa del HAT (3.3 V / 5 V).
