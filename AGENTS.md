# AGENTS.md

Instrucciones para agentes de código (Claude Code, Codex y similares) que trabajen en este repo.

## Qué es este proyecto

Un dispositivo doméstico con una Raspberry Pi y una pantalla e-paper a color Waveshare 7.3" HAT (E) que muestra dashboards configurables (precio de Bitcoin, clima, GitHub, Gmail). Un backend Node.js en la Pi obtiene los datos, guarda la configuración y los secretos, y controla la pantalla. El usuario configura todo desde un editor React en el navegador de otro equipo.

Los widgets y providers son **plugins**: cualquier dev puede agregar uno con un PR que crea una carpeta. Facilitar eso es una prioridad del proyecto.

## Leer antes de escribir código

| Documento | Para qué |
|---|---|
| [`docs/rfp.md`](docs/rfp.md) | Especificación completa y fuente de verdad. Leerla entera antes de la primera tarea. |
| [`docs/architecture.md`](docs/architecture.md) | Componentes, estructura del repo, contratos y flujos. |
| [`docs/design-patterns.md`](docs/design-patterns.md) | Qué patrón de diseño se usa dónde, y cuáles se evitan a propósito. |
| [`docs/review-2026-12-04.md`](docs/review-2026-12-04.md) | Revisión de 10 revisores: errores corregidos y por qué. |
| [`docs/plan.md`](docs/plan.md) | Fases, cards y criterios de aceptación. Qué está bloqueado y por qué. |
| [`docs/adr/README.md`](docs/adr/README.md) | Índice de decisiones con su estado (Aceptado, Aceptado en parte, Propuesto, Pendiente, Reemplazado). |
| [`docs/hardware/pinout.md`](docs/hardware/pinout.md) | Lista única de pines (rechazo y aviso) y cableado. |

## Reglas que no se negocian

1. **Respetar los invariantes `INV-001..INV-020`** del [RFP §4](docs/rfp.md#4-invariantes-normas-que-la-implementación-debe-respetar). Si una tarea los contradice, detenerse y proponer un ADR.
2. **No inventar decisiones pendientes.** Lo marcado **[PENDIENTE]** en el RFP o con estado *Pendiente* en `docs/adr/` no se implementa. Si hace falta avanzar, proponer un default reversible en un ADR nuevo con estado *Propuesto* y avisar.
3. **Distinguir confirmado, propuesto y pendiente** en código, docs y PRs. No presentar una propuesta como decisión tomada.
4. **Contratos y mocks primero, hardware después.** Ningún código fuera de `packages/display` y del adaptador de `ButtonInput` conoce GPIO, SPI ni el LCD. GPIO con las herramientas de libgpiod v2 (`gpiomon`), ver [ADR-0008](docs/adr/0008-botonera-y-reset.md). **Los botones son opcionales:** nada del camino crítico depende de ellos, y toda acción de un botón también se dispara desde el editor o la API.
5. **Sólo el `RefreshCoordinator` toca el display**, a través del `DisplayProfile`. Cada refresh termina en `sleep()`, también en errores. Mínimo 180 s entre refreshes del e-paper, también en pruebas de integración.
6. **Sólo un `DisplayProfile` arma la combinación** de adaptador, pipeline de color, política de refresh y tema ([ADR-0012](docs/adr/0012-display-profile.md)). No mezclar piezas de perfiles distintos.
7. **Los módulos se avisan con eventos, no con llamadas directas.** Un módulo publica en el bus; quien le interese, se suscribe ([ADR-0005](docs/adr/0005-coordinador-de-refresh.md)).
8. **Botones, API y tareas del sistema emiten comandos**; nunca ejecutan la acción directo. Una acción nueva es un `Command` nuevo con un solo handler. Los destructivos exigen `confirmed`. Los timers internos del coordinador (cooldown, coalescing, mantenimiento) no emiten comandos: son parte de su máquina de estados ([ADR-0005](docs/adr/0005-coordinador-de-refresh.md)).
9. **Secretos:** nunca en el frontend, en respuestas de lectura, en logs, en eventos, en URLs ni en exportaciones. El SDK aplica la auth; aun así, un provider corre en el mismo proceso y es **código confiable**: revisarlo como tal.
10. **Sin shell genérico:** las operaciones de sistema (Wi-Fi, reboot) pasan por un helper con comandos fijos.
11. **Pi 2 primero:** Node 22, ARM 32 bits, 1 GB ([ADR-0010](docs/adr/0010-plataforma-os-y-node.md)). No agregar dependencias pesadas ni nativas sin verificar que corren ahí. La Pi nunca compila: recibe un artefacto de CI ([ADR-0013](docs/adr/0013-release-y-actualizaciones.md)). No afirmar compatibilidad con otra placa sin probarla.
12. **No asumir** que el HAT (E) es un framebuffer HDMI ni que soporta refresh parcial. El encoding E6 sale del driver oficial ([ADR-0009](docs/adr/0009-formato-e6-hat-e.md)). Pines reservados y a evitar: [`docs/hardware/pinout.md`](docs/hardware/pinout.md).
13. **Tiempo:** cooldowns, timers y backoff con `clock.monotonicNow()`; la Pi no tiene reloj de hardware. Nada de `Date.now()` directo.
14. **No implementar** vault, conexiones ni comandos destructivos hasta que [ADR-0006](docs/adr/0006-autenticacion-y-pairing.md) esté aceptado.

## Widgets y providers (plugins)

Guía completa: [ADR-0011](docs/adr/0011-widgets-y-providers-como-plugins.md) (y `docs/plugins.md` cuando exista).

- **Un widget es una carpeta** en `packages/widgets/src/<id>/`; **un provider**, en `packages/providers/src/<id>/`. Crearlos con `pnpm turbo gen widget|provider|capability`, que también los registra (en orden alfabético).
- **Widgets:** función pura `({ data, config, size, theme, assets, ctx }) → JSX` con las reglas de Satori de ADR-0011 (estilos inline, `<img>` con tamaño, sólo fuentes de `packages/fonts`, [ADR-0016](docs/adr/0016-fuentes-y-temas.md)). Sin hooks, sin estado, sin red, sin Node APIs, sin `Date` (usar `ctx.now` y `fmt`), sin `dangerouslySetInnerHTML`, sin importar otros widgets. Cada slot llega como `SlotState` (unbound/loading/ok/stale/error); en un slot obligatorio, el widget sólo ve ok/stale. Imágenes sólo por `assets`. Colores sólo con tokens de `theme`.
- **Providers:** sólo piden y normalizan. Usan el `http` que reciben, nunca `fetch` global, y sólo llegan a los `hosts` de su manifiesto. Declaran `quota`, `auth` y `configSchema`. Timeouts, reintentos, cuota, validación y auth los pone el SDK: no reimplementarlos. Grabar respuestas sólo con `pnpm record` (redacta credenciales).
- **Widget y provider no se conocen**: se conectan por una capability de `packages/capabilities`, que define consulta, datos, semántica de campos y ejemplos. Cambios en capabilities sólo aditivos (datos opcionales, consultas con default); un cambio incompatible es una capability nueva. Agregar o cambiar una capability requiere revisión del mantenedor.
- **Cambiar o quitar un plugin** exige migración (`config` y `bindings`) y fixture de la versión anterior; CI lo verifica.
- Cada archivo en `assets/` declara su licencia.
- `manifest.ts` de un provider no puede importar código de red: lo usa el editor.
- Todo widget y provider pasa el kit de `packages/plugin-testing` (ejemplos completo y mínimo, loading/stale/error/unbound, glifos, colores del tema, golden images en el contenedor de CI; respuestas grabadas, 401/429/timeout, hosts).

## Cómo escribir código

- **Lo más seguro y simple.** Usar lo que ya existe (librería estándar de Node, librerías establecidas) antes de escribir algo propio. No agregar abstracciones sin un segundo consumidor.
- **Monorepo con Turborepo** ([ADR-0001](docs/adr/0001-monorepo-turborepo.md)). Apps en `apps/`, paquetes en `packages/` ([ADR-0011](docs/adr/0011-widgets-y-providers-como-plugins.md)). Un paquete sólo importa lo que declara en su `package.json`; los límites entre carpetas los hace cumplir ESLint.
- **Patrones como funciones.** En TypeScript, Strategy, Template Method y Factory se escriben con funciones y objetos, no con jerarquías de clases. Sin Singletons: la raíz de composición del servidor crea e inyecta las instancias. Ver [design-patterns.md](docs/design-patterns.md).
- **TypeScript estricto.** Validar con Zod sólo en los bordes (requests HTTP, respuestas de proveedores, lectura de la DB). Dentro del sistema, confiar en los tipos y no repetir validaciones que el compilador ya garantiza.
- **Cambios de schema o API** llevan migración y tests (INV-019).

## Tests

- Testear **comportamiento observable**, no cobertura. Un test describe algo que el usuario o el sistema nota: "dos pedidos en 10 s producen un solo refresh", "el secreto no aparece en la respuesta".
- **Nada de tests tautológicos:** no verificar que un mock devuelve lo que se le configuró, ni repetir la implementación en el test.
- Usar el `Clock` inyectado para tiempos; nunca `sleep` real en tests.
- La máquina de estados del coordinador es una función pura: testearla con eventos, sin hardware.
- Cada provider nuevo pasa `testProvider` de `packages/plugin-testing`. Cada pantalla nueva es un `DisplayProfile` ([ADR-0012](docs/adr/0012-display-profile.md)) sin duplicar lógica de dashboard.
- Golden images: generarlas y actualizarlas sólo con `pnpm golden:update` (corre en el contenedor de CI).

## Comandos

> El monorepo todavía no está inicializado (card 1.1 del [plan](docs/plan.md)). Cuando exista, actualizar esta sección.

```bash
pnpm install --frozen-lockfile
pnpm turbo dev                 # server + editor en modo desarrollo
pnpm turbo lint typecheck test # lo que corre CI
pnpm turbo build
pnpm render <dashboard.json>   # PNG 800×480 de un dashboard
pnpm preview <widget>          # PNGs de un widget con sus ejemplos
pnpm --filter @magicdashboard/widgets test <id>  # kit de plugin-testing para un widget
pnpm golden:update             # regenerar golden images (contenedor)
pnpm record <provider>         # grabar respuestas redactadas
```

## Git y PRs

- Cuenta de GitHub: **fcavazzoli**. Repo: `fcavazzoli/e-ink-magic-dashboard`.
- **No firmar commits** en este repo (`commit.gpgsign false`).
- Push por SSH con el alias `github.com-fcavazzoli`: `git push git@github.com-fcavazzoli:fcavazzoli/e-ink-magic-dashboard.git <rama>`. Las claves de 1Password autentican con otra cuenta sin permiso de escritura.
- Una rama por card. Commits en inglés con prefijo convencional (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).
- La descripción de cada PR indica: **alcance, contrato modificado, tests, riesgo de hardware y criterios de aceptación** (RFP §19.15). Si toca una decisión, enlaza el ADR. Un PR de widget o provider incluye capturas de `pnpm preview`.

## Skills disponibles

En `.claude/skills/` hay skills de terceros fijados a versiones concretas. Usarlas cuando apliquen:

| Skill | Cuándo |
|---|---|
| `react-best-practices`, `composition-patterns` | Código del editor React |
| `frontend-design`, `web-design-guidelines` | Diseño de UI del editor y de los widgets |
| `webapp-testing`, `playwright`, `frontend-testing-debugging` | Tests E2E del editor |
| `security-best-practices` | Vault, auth, API, helper privilegiado |
| `writing-guidelines` | Documentación y ADRs |

Los skills `react-best-practices` y `composition-patterns` aplican a los widgets, con una excepción: los widgets no usan hooks ni estado (Satori no los soporta).

## Idioma

Documentación, ADRs y descripciones de PR en **español**. Identificadores de código, mensajes de commit, nombres de rama y títulos de PR en **inglés**.
