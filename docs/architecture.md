# Arquitectura

> Fuente de verdad del producto: [`docs/rfp.md`](rfp.md). Este documento baja el RFP a una arquitectura concreta para el repo.
> Cada elección que el RFP no confirmó está marcada **[PROPUESTA]** y enlaza a su ADR. Lo que sigue abierto está marcado **[PENDIENTE]**.
> Las reglas que la implementación DEBE cumplir son los invariantes `INV-001..INV-020` del [RFP §4](rfp.md#4-invariantes-normas-que-la-implementación-debe-respetar).

## 1. Qué está confirmado

| Tema | Decisión | Fuente |
|---|---|---|
| Administración | Sólo desde navegador web en otro equipo; sin app nativa ni touch obligatorio | RFP §1, §20 |
| Backend | Node.js, fuente de verdad de configuración, credenciales, polling y display | RFP §3.1, §20 |
| Editor | React en el navegador; cliente del backend, nunca maneja secretos persistidos | RFP §3.1, §8 |
| Hardware inicial | Raspberry Pi 2 B (1 GB), Wi-Fi USB, LCD 7" existente | RFP §2.1 |
| Pantalla final | Waveshare 7.3" e-Paper HAT (E), 800×480, Spectra 6, SPI, refresh ~25 s, ≥180 s entre refreshes, sleep tras cada refresh | RFP §2.2 |
| Monorepo | Turborepo para apps y paquetes | Regla del proyecto → [ADR-0001](adr/0001-monorepo-turborepo.md) |

## 2. Vista de componentes

```mermaid
flowchart LR
  subgraph Browser["Navegador (otro equipo en la LAN)"]
    Editor[apps/editor<br/>React]
  end

  subgraph Pi["Raspberry Pi"]
    subgraph Server["apps/server (proceso Node)"]
      API[API HTTP]
      Repo[(SQLite)]
      Vault[Vault de secretos]
      Poller[Scheduler de polling]
      Coord[Coordinador de refresh]
      Buttons[Entrada de botones]
    end
    Renderer[packages/renderer<br/>config + snapshots → frame 800×480]
    Display[packages/display<br/>DisplayAdapter]
    Helper[Helper privilegiado<br/>Wi-Fi / reboot]
  end

  Editor <-->|HTTP LAN, sin secretos en respuestas| API
  API --> Repo
  API --> Vault
  Poller -->|providers| Ext[APIs externas]
  Poller --> Repo
  Poller -.invalida snapshot.-> Coord
  Buttons --> Coord
  API --> Coord
  Coord --> Renderer --> Display
  Display --> Out{{Archivo PNG / LCD / HAT (E) SPI}}
  API -->|comandos acotados| Helper
```

Puntos clave:

- **Un solo proceso Node** al empezar (`apps/server`), con el renderer y el display como librerías. Si el benchmark en Pi 2 muestra que el render bloquea la API, se mueve a un proceso aparte sin cambiar contratos. **[PENDIENTE]** → [ADR-0003](adr/0003-motor-y-proceso-de-render.md).
- **El coordinador de refresh es el único escritor del display** (INV-007, INV-015). Polling, botones y API sólo le piden un refresh; nunca tocan el adaptador. → [ADR-0005](adr/0005-coordinador-de-refresh.md).
- **El navegador no controla Linux** (RFP §3.3). Wi-Fi y reboot pasan por un helper con una lista cerrada de comandos.

## 3. Estructura del repo [PROPUESTA]

El RFP §3.4 propone ~13 paquetes. Para un solo desarrollador y un MVP, esta propuesta los reduce a 6 manteniendo la misma separación de puertos y adaptadores: el puerto (interfaz) vive en `core`, y cada adaptador vive en el paquete que lo implementa. Detalle y alternativa descartada en [ADR-0002](adr/0002-estructura-de-paquetes.md).

```text
apps/
  server/        # API HTTP, persistencia SQLite, vault, scheduler, coordinador, botones, helper client
  editor/        # React: dashboards, canvas 800×480, conexiones, preview, Wi-Fi
packages/
  core/          # Dominio + contratos: tipos, schemas Zod, puertos (ProviderAdapter, DisplayAdapter, Clock)
  providers/     # Adaptadores de proveedores: mock, coingecko, clima, github, gmail
  renderer/      # renderDashboard(), paleta Spectra 6, dithering, golden tests
  display/       # Adaptadores de salida: file (PNG), lcd, waveshare-e
infra/
  systemd/       # Units de servicio
  scripts/       # Instalación, diagnóstico, demos de hardware
docs/
  rfp.md  architecture.md  plan.md  adr/  hardware/
```

Reglas de dependencia (las impone Turborepo vía `package.json`, no hace falta un linter extra):

| Paquete | Puede depender de |
|---|---|
| `core` | nada del repo |
| `providers`, `renderer`, `display` | `core` |
| `server` | todos los `packages/*` |
| `editor` | `core` (tipos y schemas), y `renderer` sólo para la preview cuantizada |

`core` no conoce GPIO, SPI ni LCD (INV-004). `editor` no depende de `display` ni de `server` (RFP §19.4).

## 4. Contratos centrales

Se parte del modelo del [RFP §5](rfp.md#5-modelo-de-dominio-propuesta), con dos ajustes **[PROPUESTA]**:

1. `config` y `data` no quedan como `Record<string, unknown>`: cada `kind` de widget y cada capability (`market.quote`, `weather.current`, …) tiene su schema Zod discriminado. El tipo TypeScript se infiere del schema, así la validación sólo ocurre en los bordes (HTTP, respuestas de proveedores, lectura de la DB) y el resto del código confía en el compilador.
2. El frame que viaja del renderer al display es un tipo explícito: `{ width: 800; height: 480; format: 'rgb888'; pixels: Uint8Array }`. Cada `DisplayAdapter` convierte a su formato nativo (PNG, framebuffer LCD, encoding E6). El encoding E6 **[PENDIENTE]** se toma del demo oficial → [ADR-0009](adr/0009-formato-e6-hat-e.md).

```ts
// packages/core (borrador)
interface DisplayAdapter {
  readonly capabilities: { width: number; height: number; colorMode: 'rgb' | 'spectra6' };
  initialize(): Promise<void>;
  present(frame: Frame): Promise<void>;   // incluye esperar BUSY con timeout
  sleep(): Promise<void>;
  dispose(): Promise<void>;
}

interface ProviderAdapter<C extends Capability = Capability> {
  readonly id: ProviderId;
  readonly capabilities: readonly C[];
  readonly configSchema: z.ZodType;
  readonly rateLimit: { minIntervalMs: number };
  fetch(req: { capability: C; resource: string; connection?: DecryptedConnection }): Promise<ProviderResult<C>>;
  testConnection(connection: DecryptedConnection): Promise<ConnectionTestResult>;
}
```

Los proveedores reciben la conexión descifrada como argumento; nunca leen el vault ni la DB.

## 5. Flujos principales

**Edición:** editor → `PUT /api/dashboards/:id` → validación Zod → SQLite (con `schemaVersion`, INV-019) → el coordinador recibe "dashboard cambió" si es el activo.

**Polling:** el scheduler agrupa widgets por `(provider, capability, resource)`, respeta `minIntervalMs`, aplica timeout y backoff con jitter, guarda el snapshot y marca el dashboard como sucio. Nunca llama al display (RFP §6.3).

**Refresh:** el coordinador junta pedidos (debounce), espera el cooldown de 180 s si el adaptador es e-paper, renderiza, compara hash con el último frame, presenta y siempre termina en `sleep()` aunque `present()` falle (INV-008).

**Arranque sin red:** el coordinador renderiza el último dashboard activo con los snapshots guardados y badge de antigüedad (INV-006, INV-012).

## 6. Seguridad

- Secretos de proveedores cifrados con AES-256-GCM desde `node:crypto`, nonce por registro, `keyVersion` por registro. Clave maestra en un archivo aparte, sólo legible por el usuario del servicio. **[PROPUESTA]** → [ADR-0004](adr/0004-persistencia-y-secretos.md).
- La API de lectura devuelve `{ configured: true, last4? }`, nunca el secreto (INV-003).
- Autenticación de administración y pairing inicial **[PENDIENTE]** → [ADR-0006](adr/0006-autenticacion-y-pairing.md). Hasta resolverlo, el servidor sólo escucha en la LAN y no se implementan endpoints destructivos.
- Contraseña Wi-Fi: pasa del request al helper y al gestor de red del SO; no se guarda en SQLite. Flujo de onboarding **[PENDIENTE]** → [ADR-0007](adr/0007-onboarding-wifi.md).

## 7. Hardware

- Pines reservados por el HAT (E): GPIO 8, 10, 11, 17, 24, 25 (INV-009). Ver [`docs/hardware/pinout.md`](hardware/pinout.md).
- Botones: pines, asignación y semántica de reset **[PENDIENTE]** → [ADR-0008](adr/0008-botonera-y-reset.md).
- SO y versión de Node en Pi 2 **[PENDIENTE]** → [ADR-0010](adr/0010-plataforma-os-y-node.md). Esta decisión condiciona si se pueden usar dependencias nativas.

## 8. Testing

Se testea comportamiento observable, no cobertura (regla del proyecto). Ejemplos de lo que sí vale la pena:

- Coordinador: con un `Clock` falso, 5 pedidos en 10 s producen 1 refresh; un segundo refresh antes de 180 s espera; si `present()` falla, `sleep()` igual se llama.
- Vault: un secreto guardado no aparece en la fila de la DB ni en los logs; con otra clave no se puede leer.
- API: `GET /api/connections` nunca incluye el secreto; un payload inválido devuelve 400 y no persiste nada.
- Proveedores: un test de conformidad compartido que cada adaptador corre contra respuestas grabadas (ok, 401, timeout, stale).
- Renderer: golden images 800×480 por widget y estado.

No se escriben tests que sólo repiten la implementación (por ejemplo, verificar que un mock fue llamado con lo mismo que se le pasó).

## 9. Índice de decisiones

Ver [`docs/adr/README.md`](adr/README.md).
