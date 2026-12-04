# AGENTS.md

Instrucciones para agentes de código (Claude Code, Codex y similares) que trabajen en este repo.

## Qué es este proyecto

Un dispositivo doméstico con una Raspberry Pi y una pantalla e-paper a color Waveshare 7.3" HAT (E) que muestra dashboards configurables (precio de Bitcoin, clima, GitHub, Gmail). Un backend Node.js en la Pi obtiene los datos, guarda la configuración y los secretos, y controla la pantalla. El usuario configura todo desde un editor React en el navegador de otro equipo.

## Leer antes de escribir código

| Documento | Para qué |
|---|---|
| [`docs/rfp.md`](docs/rfp.md) | Especificación completa y fuente de verdad. Leerla entera antes de la primera tarea. |
| [`docs/architecture.md`](docs/architecture.md) | Componentes, estructura del repo, contratos y flujos. |
| [`docs/plan.md`](docs/plan.md) | Fases, cards y criterios de aceptación. Qué está bloqueado y por qué. |
| [`docs/adr/README.md`](docs/adr/README.md) | Índice de decisiones con su estado (Aceptado, Propuesto, Pendiente). |
| [`docs/hardware/pinout.md`](docs/hardware/pinout.md) | Pines reservados por el HAT y cableado. |

## Reglas que no se negocian

1. **Respetar los invariantes `INV-001..INV-020`** del [RFP §4](docs/rfp.md#4-invariantes-normas-que-la-implementación-debe-respetar). Si una tarea los contradice, detenerse y proponer un ADR.
2. **No inventar decisiones pendientes.** Lo marcado **[PENDIENTE]** en el RFP o con estado *Pendiente* en `docs/adr/` no se implementa. Si hace falta avanzar, proponer un default reversible en un ADR nuevo con estado *Propuesto* y avisar.
3. **Distinguir confirmado, propuesto y pendiente** en código, docs y PRs. No presentar una propuesta como decisión tomada.
4. **Contratos y mocks primero, hardware después.** Ningún código fuera de `packages/display` y del coordinador conoce GPIO, SPI ni el LCD.
5. **Sólo el `RefreshCoordinator` toca el display.** Polling, API y botones piden un refresh; nunca llaman al adaptador. Cada refresh termina en `sleep()`, también en errores. Mínimo 180 s entre refreshes del e-paper, también en pruebas de integración.
6. **Secretos:** nunca en el frontend, en respuestas de lectura, en logs, en URLs ni en exportaciones.
7. **Sin shell genérico:** las operaciones de sistema (Wi-Fi, reboot) pasan por un helper con comandos fijos.
8. **Pi 2 primero:** no agregar dependencias pesadas ni nativas sin verificar que corren en ARM 32 bits con 1 GB de RAM ([ADR-0010](docs/adr/0010-plataforma-os-y-node.md)). No afirmar compatibilidad con Pi Zero sin probarla.
9. **No asumir** que el HAT (E) es un framebuffer HDMI ni que soporta refresh parcial. El encoding E6 sale del demo oficial ([ADR-0009](docs/adr/0009-formato-e6-hat-e.md)).

## Cómo escribir código

- **Lo más seguro y simple.** Usar lo que ya existe (librería estándar de Node, librerías establecidas) antes de escribir algo propio. No agregar abstracciones sin un segundo consumidor.
- **Monorepo con Turborepo** ([ADR-0001](docs/adr/0001-monorepo-turborepo.md)). Apps en `apps/`, paquetes en `packages/` ([ADR-0002](docs/adr/0002-estructura-de-paquetes.md)). Un paquete sólo importa lo que declara en su `package.json`.
- **TypeScript estricto.** Validar con Zod sólo en los bordes (requests HTTP, respuestas de proveedores, lectura de la DB). Dentro del sistema, confiar en los tipos y no repetir validaciones que el compilador ya garantiza.
- **Cambios de schema o API** llevan migración y tests (INV-019).

## Tests

- Testear **comportamiento observable**, no cobertura. Un test describe algo que el usuario o el sistema nota: "dos pedidos en 10 s producen un solo refresh", "el secreto no aparece en la respuesta".
- **Nada de tests tautológicos:** no verificar que un mock devuelve lo que se le configuró, ni repetir la implementación en el test.
- Usar el `Clock` inyectado para tiempos; nunca `sleep` real en tests.
- Cada proveedor nuevo pasa la suite de conformidad de `ProviderAdapter`. Cada display nuevo implementa `DisplayAdapter` sin duplicar lógica de dashboard.

## Comandos

> El monorepo todavía no está inicializado (card 1.1 del [plan](docs/plan.md)). Cuando exista, actualizar esta sección.

```bash
pnpm install
pnpm turbo dev         # server + editor en modo desarrollo
pnpm turbo test        # tests de todos los paquetes
pnpm turbo typecheck
pnpm turbo build
```

## Git y PRs

- Cuenta de GitHub: **fcavazzoli**. Repo: `fcavazzoli/e-ink-magic-dashboard`.
- **No firmar commits** en este repo (`commit.gpgsign false`).
- Push por SSH con el alias `github.com-fcavazzoli`: `git push git@github.com-fcavazzoli:fcavazzoli/e-ink-magic-dashboard.git <rama>`. Las claves de 1Password autentican con otra cuenta sin permiso de escritura.
- Una rama por card. Commits con prefijo convencional (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
- La descripción de cada PR indica: **alcance, contrato modificado, tests, riesgo de hardware y criterios de aceptación** (RFP §19.15). Si toca una decisión, enlaza el ADR.

## Skills disponibles

En `.claude/skills/` hay skills de terceros fijados a versiones concretas. Usarlas cuando apliquen:

| Skill | Cuándo |
|---|---|
| `react-best-practices`, `composition-patterns` | Código del editor React |
| `frontend-design`, `web-design-guidelines` | Diseño de UI del editor y de los widgets |
| `webapp-testing`, `playwright`, `frontend-testing-debugging` | Tests E2E del editor |
| `security-best-practices` | Vault, auth, API, helper privilegiado |
| `writing-guidelines` | Documentación y ADRs |

## Idioma

Documentación, ADRs y descripciones de PR en **español**. Identificadores de código en inglés.
