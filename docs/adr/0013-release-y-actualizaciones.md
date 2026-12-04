# ADR-0013 — Release, actualización y rollback en la Pi

- **Estado:** Propuesto
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §12.2, §14; INV-016, INV-019; [ADR-0001](0001-monorepo-turborepo.md), [ADR-0004](0004-persistencia-y-secretos.md), [ADR-0010](0010-plataforma-os-y-node.md); [revisión](../review-2026-12-04.md) D7

## Contexto

Los plugins se compilan dentro del servidor, así que cada widget o provider nuevo requiere una release nueva en la Pi. Instalar dependencias y compilar el monorepo en una Pi 2 con 1 GB es lento y puede quedarse sin memoria, `turbo` podría no tener binario armv7, y los módulos nativos (`better-sqlite3`, `@resvg/resvg-js`) tienen que ser de ARM.

## Decisión

1. **CI construye el artefacto** al taggear una versión: bundle del servidor, editor ya construido (assets estáticos que sirve el servidor) y `node_modules` de producción instalados en un contenedor `arm32v7` (QEMU), así los módulos nativos salen compilados para la Pi. Resultado: `eink-dashboard-<versión>-armv7.tar.gz` con checksum.
2. **En la Pi**, un script (`infra/scripts/update.sh`) descarga o recibe el tarball, verifica el checksum y lo instala en `/opt/eink-dashboard/releases/<versión>`.
3. **Cambio atómico:** symlink `current` → nueva versión; `systemctl restart`.
4. **Al arrancar:** backup de la DB con `VACUUM INTO`, migraciones ([ADR-0004](0004-persistencia-y-secretos.md)), health check.
5. **Rollback automático** si la migración o el health check fallan: symlink a la versión anterior y restaurar el backup.
6. Se conservan las últimas 3 releases y sus backups.

## Consecuencias

- La Pi nunca compila ni corre `pnpm install`.
- El mismo artefacto sirve para la Pi Zero 2 W sólo si se arma para arm64 ([ADR-0010](0010-plataforma-os-y-node.md)).

## Preguntas abiertas

- ¿El dispositivo busca actualizaciones solo (GitHub Releases) o se actualiza a mano? Propuesta: a mano en el MVP, con un comando desde el editor más adelante.
