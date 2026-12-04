# ADR-0001 — Monorepo con Turborepo, pnpm y TypeScript

- **Estado:** Aceptado (Turborepo, TypeScript) / Propuesto (pnpm, Vitest)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §3.4, §16 "Inicializar monorepo TypeScript"; reglas del proyecto

## Contexto

Las reglas del proyecto piden usar Turborepo para organizar apps, paquetes y dependencias. El RFP pide TypeScript y contratos compartidos entre backend, editor y renderer.

## Decisión

- **Turborepo** como orquestador de tareas (`build`, `dev`, `test`, `lint`, `typecheck`) con caché local.
- **TypeScript** en modo `strict` en todos los paquetes, con un `tsconfig` base compartido.
- **[Propuesto] pnpm workspaces** como gestor de paquetes: es el que la documentación de Turborepo usa por defecto y su `node_modules` estricto evita dependencias fantasma entre paquetes.
- **[Propuesto] Vitest** para tests unitarios y de integración: funciona igual en Node y en el editor (Vite), sin configuración extra para TypeScript.
- Workspaces: `apps/*` y `packages/*`.

## Consecuencias

- Un paquete sólo puede importar lo que declara en su `package.json`, lo que hace visibles las reglas de dependencia de [ADR-0002](0002-estructura-de-paquetes.md).
- En la Pi sólo se instala el build de producción de `apps/server` y sus dependencias (`turbo prune server`), no todo el monorepo.

## Preguntas abiertas

- La versión de Node de desarrollo debe coincidir con la que corra en la Pi ([ADR-0010](0010-plataforma-os-y-node.md)). Se fija en `.nvmrc` y `engines` cuando se resuelva.
