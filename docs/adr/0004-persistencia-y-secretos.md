# ADR-0004 — SQLite y cifrado de secretos

- **Estado:** Propuesto (la política de backup y recuperación de claves sigue pendiente, RFP §18.15)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §6.4, §13, §14; INV-002, INV-003, INV-013, INV-014, INV-019; [ADR-0010](0010-plataforma-os-y-node.md), [ADR-0013](0013-release-y-actualizaciones.md); [revisión](../review-2026-12-04.md)

## Decisión

### Base de datos

- **SQLite con `better-sqlite3`** (Node 22 tiene `node:sqlite` sólo como experimental, [ADR-0010](0010-plataforma-os-y-node.md)). Las consultas viven detrás de repositorios en `apps/server`.
- **Compilación para la Pi (obligatoria):** `better-sqlite3` v13 no publica prebuild `linux-arm` (armv7); el último que lo tuvo fue v12.12.0. Por eso el artefacto de release compila los módulos nativos en CI, dentro de un contenedor QEMU `arm32v7` con Raspberry Pi OS Trixie ([ADR-0013](0013-release-y-actualizaciones.md)). No es un respaldo opcional: es el único camino. La Pi nunca compila.
- `journal_mode=WAL`, `synchronous=NORMAL` (`FULL` en transacciones del vault), `foreign_keys=ON`, `busy_timeout`.
- **Migraciones:** un único runner al arrancar, después del backup ([ADR-0013](0013-release-y-actualizaciones.md)), dentro de una transacción: primero SQL (`PRAGMA user_version`), después documentos de dashboard (`schemaVersion`), después instancias de widget (`migrations` de cada widget, [ADR-0011](0011-widgets-y-providers-como-plugins.md)). Los resultados se escriben de vuelta. Si `user_version` es más nuevo que el código (rollback), el servidor no arranca y lo dice.
- **Backups** con `VACUUM INTO`, nunca copiando el archivo vivo.
- **Escrituras atómicas** de archivos (frame, imágenes): archivo temporal → `fsync` → `rename` → `fsync` del directorio.
- **Snapshots en SQLite**, una fila por `SnapshotKey`, con los campos de `Snapshot` de [architecture §5](../architecture.md#5-contratos-centrales): `key`, `providerId`, `capabilityId`, `data`, `dataHash`, `observedAt`, `fetchedAt`, `seq`, `lastError`.
  - Cada pedido exitoso actualiza **siempre** `fetchedAt` (y `seq`): es una escritura chica.
  - `data` y `dataHash` se reescriben **sólo si cambió el hash** del dato.
  - Un pedido fallido conserva `data` y guarda `lastError`.
  - Una respuesta con `seq` menor que la guardada se descarta.
- El último frame presentado va en disco; los intermedios, en tmpfs.
- **Retención:** poda periódica de `RefreshHistory` y `AuditEvent` por cantidad y antigüedad; caché de imágenes con LRU y borrado de lo que ningún snapshot referencia.

### Secretos

- AES-256-GCM con `node:crypto`, nonce aleatorio de 12 bytes por registro.
- **Keyring** `{ versión → clave de 32 bytes }` en un archivo aparte. Cada registro guarda su `keyVersion`.
- **[PROPUESTA] Dueño del keyring: el usuario del servicio, permisos `0400`.** El [RFP §6.4](../rfp.md#64-persistencia) sugiere un archivo de root. Motivo del cambio: el servicio tiene que leer la clave sin escalar privilegios; que el dueño sea root no protege nada frente a un root comprometido (que puede leer cualquier archivo), y obligaría a pasar cada descifrado por un helper privilegiado. Con `0400` y dueño el usuario del servicio, ningún otro usuario sin privilegios lo lee y el proceso no puede reescribirlo por accidente.
- **AAD** = `connectionId` + nombre del campo (p. ej. `access_token`, `refresh_token`) + `keyVersion`, así un secreto no se puede copiar a otra fila ni a otro campo.
- **Generación de clave:** sólo si no hay filas cifradas. Si hay filas y falta la clave, el servidor arranca en modo degradado: las conexiones quedan "requiere re-autenticar". Nunca se genera una clave nueva en silencio.
- **Rotación:** agregar la clave nueva al keyring → re-cifrar todas las filas en una transacción → backup → quitar la clave vieja.
- **Factory reset** (cuando se apruebe la política): borrar el keyring es el borrado criptográfico de los secretos.

## Límites (para el threat model)

- La clave está en la misma SD que la DB: **quien roba la SD o tiene root, descifra**. El cifrado protege una copia o exportación de la DB sola.
- Un backup de la DB sin el keyring no expone secretos; restaurar requiere ambos.
- Exportar un dashboard sólo incluye referencias a conexiones (INV-014).

## Preguntas abiertas

- Política de backup y recuperación de la clave (RFP §18.15).
