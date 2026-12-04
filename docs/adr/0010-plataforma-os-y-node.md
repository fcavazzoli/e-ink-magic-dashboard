# ADR-0010 — Raspberry Pi OS y versión de Node

- **Estado:** Pendiente (se resuelve en Fase 0)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §12.1, §18.6; INV-016

## Contexto

La Pi 2 Model B v1.1 usa un BCM2836 (ARMv7, 32 bits); la v1.2 usa un BCM2837 (ARMv8, que también corre 32 bits). La futura Pi Zero original es ARMv6, sin binarios oficiales recientes de Node. La versión de Node define qué dependencias nativas (SQLite, render) tienen binarios disponibles.

## Plan

1. En la Pi: `cat /proc/cpuinfo`, `uname -m`, `cat /etc/os-release`. Registrar revisión de placa y SO.
2. Verificar en nodejs.org qué versión LTS vigente publica binarios `linux-armv7l` (no asumir; cambia entre versiones).
3. Instalar esa versión, correr un "hola mundo" HTTP y medir RAM base.
4. Fijar la versión en `.nvmrc`, `engines` del `package.json` raíz y el script de instalación.

## Preguntas abiertas

- Si ninguna LTS vigente publica armv7l: ¿build no oficial (unofficial-builds.nodejs.org) o cambiar de placa antes?
- Pi Zero: queda fuera hasta Fase 5 (RFP §18.1).
