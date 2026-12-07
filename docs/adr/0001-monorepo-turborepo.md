# ADR-0001 — Monorepo with Turborepo, pnpm and TypeScript

- **Status:** Accepted (Turborepo, project rule; scope `@magicdashboard`, tano, 2026-12-04) / Proposed (TypeScript, pnpm, Vitest, `allowBuilds`)
- **Date:** 2026-12-04
- **Related:** RFP §3.4, §16 "Initialize TypeScript monorepo"; project rules

## Context

The project rules tell us to use Turborepo to organize apps, packages and dependencies. The RFP asks for TypeScript and for contracts that the backend, the editor and the renderer share.

## Decision

- **Turborepo** is the task orchestrator (`build`, `dev`, `test`, `lint`, `typecheck`), with a local cache.
- **[Proposed] TypeScript** in `strict` mode in all packages, with one shared base `tsconfig`. The RFP lists it as a candidate (§8.3) and in the title of the §16 card. tano approved contracts that assume it.
- **[Proposed] pnpm workspaces** is the package manager. The Turborepo documentation uses it by default. Its strict `node_modules` prevents phantom dependencies between packages.
- **[Proposed] Vitest** for unit tests and integration tests. It works the same in Node and in the editor (Vite), with no extra configuration for TypeScript.
- Workspaces: `apps/*` and `packages/*`. npm scope **`@magicdashboard`** (tano, 2026-12-04; [ADR-0015](0015-types-package-and-dependencies.md)).

- **Pinned dependencies** (tano asks for fixed versions of third-party sources): exact versions in `package.json`, the `packageManager` field, `.nvmrc` and `engines` (Node 22, [ADR-0010](0010-os-platform-and-node.md)), `pnpm install --frozen-lockfile` in CI, and Renovate with grouped and reviewed updates.
- **Zod 4 and Satori with an exact version** (Satori 0.64.x; the lockfile records the specific version). A change of the Satori version can move pixels. Update it in a separate PR that regenerates the golden images.
- **[Proposed] Install scripts are blocked by default with `allowBuilds`** in `pnpm-workspace.yaml`. It replaces `onlyBuiltDependencies`, which pnpm v11 removed ([pnpm settings: build](https://pnpm.io/settings/build)). In pnpm, the build scripts of dependencies are blocked by default. The list enables only `better-sqlite3` and the other native modules that we review (for example, the rasterizer of [ADR-0003](0003-render-engine-and-process.md)). To add a module to the list, a review by the maintainer is necessary, the same as for the lockfile.
- `turbo` runs only in development and CI. It does not publish an armv7 binary, so it cannot run on the Pi. The Pi receives an artifact that CI already built ([ADR-0013](0013-release-and-updates.md)).

## Consequences

- A package can import only what it declares in its `package.json`. This makes the dependency rules of [ADR-0011](0011-widgets-and-providers-as-plugins.md) visible. ESLint enforces the boundaries between folders inside a package.
- The Pi installs only the release artifact of `apps/server` (with the editor already built), not the monorepo.

## Open questions

- None. Card 1.1 pinned Node 22.22.3 in `.nvmrc` (22.23.5 since 2026-12-07), Node 22 in `engines` and pnpm 11.29.0 in `packageManager` (the exact values are in [ADR-0018](0018-phase-1-implementation-defaults.md), Proposed). The Pi must use the same Node 22 version ([ADR-0010](0010-os-platform-and-node.md)).
