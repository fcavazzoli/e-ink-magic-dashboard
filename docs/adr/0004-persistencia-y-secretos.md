# ADR-0004 — SQLite y cifrado de secretos

- **Estado:** Propuesto
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §6.4, §13; INV-002, INV-003, INV-013, INV-014, INV-019

## Contexto

El backend es la única fuente de verdad (INV-002) y debe guardar dashboards, metadatos de conexiones, snapshots y secretos cifrados en una tarjeta SD.

## Decisión

- **SQLite** en un archivo local, con migraciones SQL numeradas que corren al arrancar.
- Driver: `node:sqlite` (incluido en Node, sin compilar nada en ARM) si la versión de Node elegida en [ADR-0010](0010-plataforma-os-y-node.md) lo trae estable; si no, `better-sqlite3`. Las consultas viven detrás de repositorios en `apps/server`, así el cambio de driver no sale de ahí.
- Dashboards guardados como JSON validado con su `schemaVersion`; las migraciones de documento son funciones `vN → vN+1` con test cada una (INV-019).
- **Secretos:** AES-256-GCM con `node:crypto`, nonce aleatorio de 12 bytes por registro, `keyVersion` por registro, y el `connectionId` como dato autenticado (AAD) para que un secreto no se pueda copiar a otra fila.
- **Clave maestra:** archivo de 32 bytes fuera del directorio de la DB, permisos `0400`, dueño el usuario del servicio. Se genera en la instalación si no existe.
- Escrituras de frames y snapshots grandes: archivo temporal + `rename` (atómico).

## Consecuencias y límites

- Quien tenga root o la SD física puede leer la clave y descifrar. Sin TPM no hay forma de evitarlo; se documenta y no se promete más (RFP §6.4).
- Un backup de la DB sin la clave no expone secretos. Restaurar requiere ambos.
- Exportar un dashboard sólo incluye `connectionId` (INV-014).

## Preguntas abiertas

- Política de backup y recuperación de la clave (RFP §18.15).
- Retención de snapshots e historial para cuidar la SD.
