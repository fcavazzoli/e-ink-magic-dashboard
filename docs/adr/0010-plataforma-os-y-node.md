# ADR-0010 — Raspberry Pi OS y versión de Node

- **Estado:** Aceptado en parte (tano, 2026-12-04): **Raspberry Pi OS Trixie armhf** y **Node 22 LTS en la Pi 2**, con plan antes de su EOL. Pendiente: revisión de placa (Fase 0) y salida antes del EOL de Node 22
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §12.1, §18.1, §18.6; INV-016; [revisión](../review-2026-12-04.md) F1, F3

## Contexto

Verificado en `nodejs.org/dist/index.json` (2026-12-04):

| Línea | Estado | `linux-armv7l` oficial |
|---|---|---|
| Node 22 "Jod" | LTS en mantenimiento, **EOL 2027-04-30** (confirmado) | Sí |
| Node 24 "Krypton" | LTS en mantenimiento desde 2026-10-20 | No (armv7 pasó a "experimental" en v24, nodejs/node#58071) |
| Node 26 "Lithium" | LTS activo desde 2026-10-28 | No |

`unofficial-builds.nodejs.org` no publica armv7l. Debian trixie trae `nodejs` 20.x para armhf con parches de seguridad de Debian.

Raspberry Pi OS **Trixie** (Debian 13) es la versión actual; Bookworm pasó a "Legacy". Trixie trae glibc 2.41 y libgpiod 2.2.1.

La Pi 2 Model B v1.1 es ARMv7 (BCM2836); la v1.2 es ARMv8 (BCM2837) pero Raspberry Pi OS de 64 bits no la lista oficialmente.

La Pi Zero original (ARMv6) no tiene builds de Node ≥ 24 ni binario de resvg: **no es viable** con este stack.

## Decisión

- **Raspberry Pi OS Trixie, 32 bits (armhf)** (tano, 2026-12-04). Consecuencias: glibc 2.41 (el contenedor de CI que compila los módulos nativos usa Debian Trixie armhf, con la misma glibc, [ADR-0013](0013-release-y-actualizaciones.md)) y libgpiod v2, que se usa por su CLI `gpiomon` ([ADR-0008](0008-botonera-y-reset.md)).
- **Node 22 LTS** en la Pi 2 y en desarrollo, con el **binario oficial `linux-armv7l`** de nodejs.org (no el `nodejs` de Debian). Se fija en `.nvmrc`, `engines` y `packageManager` del `package.json` raíz.
- Consecuencia para [ADR-0004](0004-persistencia-y-secretos.md): en Node 22, `node:sqlite` es experimental (estabilidad 1.1). Se usa **`better-sqlite3`**. Como v13 no publica prebuild armv7, el artefacto de release lo compila en CI, siempre ([ADR-0013](0013-release-y-actualizaciones.md)).
- **Antes de 2027-04-30** hay que elegir una de estas salidas (decisión de tano, con fecha límite **2027-03-01**):
  1. Pasar a una placa ARMv8 con SO de 64 bits (Pi 3/4/5 o **Pi Zero 2 W**) y Node LTS vigente. Recomendada.
  2. Pi 2 v1.2 con SO de 64 bits (no oficial).
  3. Quedarse en Node 20/22 de Debian armhf, con los parches que publique Debian.
- **Portabilidad (RFP §12.3):** el objetivo "Pi Zero" se interpreta como **Pi Zero 2 W** (ARMv8, 512 MB). Confirmar con tano en Fase 5 (RFP §18.1).

## Fase 0 — qué se registra

1. `cat /proc/cpuinfo`, `uname -m`, `cat /etc/os-release`: revisión de placa y SO.
2. Instalar Node 22 armv7l, correr un servidor HTTP mínimo y medir RAM base.
3. Probar en la Pi `better-sqlite3` y `@resvg/resvg-js` compilados en el contenedor QEMU de CI ([ADR-0013](0013-release-y-actualizaciones.md)): que carguen y funcionen.

## Preguntas abiertas

- Salida antes del EOL de Node 22 (ver arriba).
