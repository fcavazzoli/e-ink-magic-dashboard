# ADR-0001 — Monorepo con Turborepo, pnpm y TypeScript

- **Estado:** Aceptado (Turborepo, regla del proyecto) / Propuesto (TypeScript, pnpm, Vitest)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §3.4, §16 "Inicializar monorepo TypeScript"; reglas del proyecto

## Contexto

Las reglas del proyecto piden usar Turborepo para organizar apps, paquetes y dependencias. El RFP pide TypeScript y contratos compartidos entre backend, editor y renderer.

## Decisión

- **Turborepo** como orquestador de tareas (`build`, `dev`, `test`, `lint`, `typecheck`) con caché local.
- **[Propuesto] TypeScript** en modo `strict` en todos los paquetes, con un `tsconfig` base compartido. El RFP lo lista como candidato (§8.3) y en el título de la card de §16; tano aprobó contratos que lo asumen.
- **[Propuesto] pnpm workspaces** como gestor de paquetes: es el que la documentación de Turborepo usa por defecto y su `node_modules` estricto evita dependencias fantasma entre paquetes.
- **[Propuesto] Vitest** para tests unitarios y de integración: funciona igual en Node y en el editor (Vite), sin configuración extra para TypeScript.
- Workspaces: `apps/*` y `packages/*`.

- **Dependencias fijadas** (tano pide versiones fijas de fuentes de terceros): versiones exactas en `package.json`, campo `packageManager`, `.nvmrc` y `engines` (Node 22, [ADR-0010](0010-plataforma-os-y-node.md)), `pnpm install --frozen-lockfile` en CI, `onlyBuiltDependencies` para bloquear scripts de instalación, Renovate con actualizaciones agrupadas y revisadas.
- `turbo` sólo corre en desarrollo y CI; la Pi recibe un artefacto ya construido ([ADR-0013](0013-release-y-actualizaciones.md)).

## Consecuencias

- Un paquete sólo puede importar lo que declara en su `package.json`, lo que hace visibles las reglas de dependencia de [ADR-0011](0011-widgets-y-providers-como-plugins.md). Los límites entre carpetas dentro de un paquete los hace cumplir ESLint.
- En la Pi sólo se instala el artefacto de release de `apps/server` (con el editor ya construido), no el monorepo.

## Preguntas abiertas

- La versión de Node de desarrollo debe coincidir con la que corra en la Pi ([ADR-0010](0010-plataforma-os-y-node.md)). Se fija en `.nvmrc` y `engines` cuando se resuelva.
