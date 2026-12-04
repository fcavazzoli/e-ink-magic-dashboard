# ADR-0011 — Widgets y providers como plugins

- **Estado:** Aceptado (tano, 2026-12-04). Reemplaza a [ADR-0002](0002-estructura-de-paquetes.md). Incluye las correcciones de la [revisión de 10 revisores](../review-2026-12-04.md)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §5, §7, §8.4, §9.2; INV-003, INV-004, INV-006, INV-010, INV-014, INV-019, INV-020; [ADR-0003](0003-motor-y-proceso-de-render.md); [revisión de patrones](../design-patterns.md)

## Contexto

tano pidió (2026-12-04) que:

1. Sea **muy fácil desarrollar un widget nuevo**.
2. Un widget pueda usar **varios providers**. Ejemplo: un widget de precio muestra símbolo, precio, variación por período e imagen (logo), alimentado por CoinGecko, CoinMarketCap u otro.
3. **Otros desarrolladores** puedan diseñar los suyos y mandarlos por **PR a este repo**.

## Requisitos

| # | Requisito | Por qué |
|---|---|---|
| R1 | Un widget nuevo es **una carpeta**. No se tocan otros paquetes, salvo una línea de registro que se genera sola. | Facilidad y PRs chicos |
| R2 | Un provider nuevo es **una carpeta**. | Ídem |
| R3 | Widget y provider no se conocen: se encuentran a través de un **contrato de datos** compartido. | Un widget, muchos providers (INV-010) |
| R4 | El mismo código del widget se ve en el editor y en la pantalla. | El contribuidor ve lo que va a salir |
| R5 | Un widget no hace red ni lee secretos, y su output no puede ejecutar código en el editor. | Revisar PRs de terceros con menos riesgo (INV-003) |
| R6 | Se desarrolla y testea sin Pi, sin backend y sin API keys. | Facilidad |
| R7 | Corre en Pi 2 (ARM 32 bits, 1 GB). | INV-016 |

## Los tres conceptos

```mermaid
flowchart LR
  P1[Provider CoinGecko] -- provee --> C[(Capability<br/>market.quote)]
  P2[Provider CoinMarketCap] -- provee --> C
  P3[Mock automático] -- provee --> C
  C -- consume --> W1[Widget precio]
  C -- consume --> W2[Widget ticker de varios activos]
```

- **Capability**: contrato de datos con nombre (`market.quote`). Define el schema de la **consulta**, el schema de los **datos**, la **semántica** de cada campo y **ejemplos** canónicos.
- **Provider**: habla con un servicio externo y devuelve datos de una o más capabilities. No dibuja nada.
- **Widget**: recibe datos normalizados y devuelve una vista. No hace red, no ve credenciales, no sabe de qué provider vienen los datos.

---

## Decisión 1: empaquetado — un paquete `widgets` y otro `providers`, una carpeta por plugin

Propuesta de tano. Alternativas evaluadas:

| Alternativa | Resultado |
|---|---|
| **A.** Un paquete del workspace por plugin | Descartada: un `package.json`/`tsconfig` por widget es burocracia, porque un widget sólo depende del SDK y de las capabilities. Queda como salida para un plugin con dependencias pesadas. |
| **B.** Un paquete `widgets` y otro `providers`, una carpeta por plugin | **Elegida.** |
| **C.** Plugins instalables en tiempo de ejecución sin PR | Fuera de alcance: código de terceros sin revisar en el proceso que tiene los secretos, con sandbox y firma que pesan en una Pi 2. Como los plugins se definen con `defineWidget`/`defineProvider` y no dependen del servidor, se puede reconsiderar sin reescribirlos. |
| **D.** Widgets declarativos (JSON) | No como base. Puede existir como **un widget más** ("plantilla"). |

```text
packages/widgets/                 # @eink/widgets (scope provisorio)
  package.json
  src/index.ts                    # registro, ordenado alfabéticamente (lo edita el generador)
  src/price/
    index.tsx                     # defineWidget(...)
    fixtures.ts                   # opcional: casos propios además de los ejemplos de la capability
    assets/                       # PNG/SVG propios, con LICENSE o campo de licencia
    __golden__/                   # imágenes de referencia de los tests
    price.test.ts
    README.md
packages/providers/               # @eink/providers
  package.json                    # exports: "." (runtime, sólo servidor) y "./manifest" (navegador)
  src/index.ts                    # registro de runtimes
  src/manifest.ts                 # registro de manifiestos
  src/coingecko/
    manifest.ts                   # id, nombre, auth, hosts, quota, configSchema, capabilities
    index.ts                      # defineProvider(manifest, ...) — sólo servidor
    recordings/                   # respuestas HTTP grabadas y redactadas
    coingecko.test.ts
packages/capabilities/
  src/market-quote.ts             # defineCapability(...) + ejemplos
```

- El registro (`index.ts`) es una lista explícita que el compilador verifica, ordenada alfabéticamente para que dos PRs no choquen en la misma línea.
- Los límites entre carpetas los hace cumplir ESLint (`eslint-plugin-boundaries` + `no-restricted-imports`). Tabla de dependencias: [architecture §4](../architecture.md#4-estructura-del-repo).
- Tocar un widget re-testea el paquete `widgets` entero (Turborepo cachea por paquete). En local, `vitest --changed`.

## Decisión 2: los widgets son JSX puro renderizado con Satori

| Alternativa | Resultado |
|---|---|
| **A.** Componente JSX puro, CSS que soporta Satori | **Elegida.** El mismo componente se dibuja en el DOM del editor y en el servidor (Satori → SVG → bitmap). |
| **B.** Función de dibujo sobre Canvas | Descartada: cada widget calcula posiciones y cortes de texto a mano. |
| **C.** HTML completo con Chromium headless | Sólo como motor de respaldo si Satori no rinde en la Pi 2 ([ADR-0003](0003-motor-y-proceso-de-render.md)); acepta el mismo JSX. |

### Reglas de Satori que el SDK documenta y el kit verifica

Según el README de Satori (0.63): layout con flexbox y grid (motor Taffy), bordes, `border-radius`, transforms, opacidad, `lineClamp` y `textOverflow: ellipsis` (sólo sobre texto plano sin elementos inline), fuentes TTF/OTF/WOFF/WOFF2.

- Componentes **puros**: sin hooks ni estado.
- **Estilos inline** (`style={{...}}`), no `className`.
- `<img>` siempre con `width` y `height`.
- **No hay fuentes del sistema**: sólo las del registro de fuentes del SDK (subsets Latin extendido + símbolos usados como ₿, °, ▲▼). Un glifo que no está en las fuentes sale como cuadrado vacío; el kit lo detecta.
- **Emoji** sólo desde el set de SVG empaquetado en el SDK (sin CDN: el render tiene que funcionar offline).
- El editor dibuja cada widget dentro de un contenedor con un **reset CSS igual al de Satori** (`display: flex`, `box-sizing: border-box`, `margin: 0`, `overflow: hidden`) y carga las **mismas fuentes** con `@font-face`. La preview exacta la genera el servidor.

## Decisión 3: widget y provider se conectan por capabilities y slots

### Capability

```ts
// packages/capabilities/src/market-quote.ts
export const marketQuote = defineCapability({
  id: 'market.quote',
  query: z.object({
    symbol: z.string().describe('Ticker en mayúsculas (BTC, ETH). Cada provider lo traduce a su id interno.'),
    currency: z.string().default('USD').describe('Código ISO 4217 o ticker (USD, EUR, BTC).'),
  }),
  data: z.object({
    symbol: z.string(),
    price: z.number(),
    currency: z.string(),
    change: z.object({ '1h': z.number(), '24h': z.number(), '7d': z.number() }).partial()
      .describe('Variación porcentual por ventana. Cada provider llena las que tenga.'),
    icon: imageRef().optional(),
  }),
  examples: {
    full: { /* todos los campos */ },
    minimal: { /* sólo obligatorios */ },
  },
});
```

- Los **ejemplos** de la capability alimentan los fixtures de todos los widgets, el kit de providers y un **provider mock automático** por capability: un widget nuevo no necesita escribir fixtures para empezar, y el editor siempre tiene datos de ejemplo.
- **Evolución:** sólo cambios aditivos (campos de datos opcionales; campos de consulta con default). Un cambio incompatible es una capability nueva (`market.quote.v2`) que puede traer `fromV1(query)`. La v1 queda en el repo mientras algún widget o provider la use. Agregar o cambiar una capability requiere revisión del mantenedor (CODEOWNERS).
- Antes de calcular la `SnapshotKey`, la consulta se normaliza: se aplican defaults y se serializa en forma canónica. `{symbol:'BTC'}` y `{symbol:'BTC', currency:'USD'}` son la misma clave.

### Widget

```tsx
// packages/widgets/src/price/index.tsx
export default defineWidget({
  id: 'price',
  version: 1,
  name: { es: 'Precio de un activo', en: 'Asset price' },
  data: {
    quote: slot(marketQuote),
  },
  config: z.object({ changeWindow: z.enum(['1h', '24h', '7d']).default('24h') }),
  size: { min: { w: 160, h: 90 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  render: ({ data, config, size, theme, assets, ctx }) => <PriceCard ... />,
});

// packages/widgets/src/ticker/index.tsx — varios activos
data: { quotes: slot(marketQuote, { many: true, max: 6 }) },
```

Lo que recibe `render`:

| Prop | Contenido |
|---|---|
| `data.<slot>` | `SlotState`: `{ status: 'ok' \| 'stale' \| 'error' \| 'unbound', value?, observedAt?, error? }`. Con `many: true`, una lista de `SlotState`. |
| `config` | Config validada del widget. |
| `size` | `{ w, h }` en píxeles del canvas 800×480. |
| `theme` | Tokens semánticos del `DisplayProfile` (`fg`, `bg`, `muted`, `positive`, `negative`, `accent`, `warning`) y fuentes. |
| `assets` | Imágenes resueltas: `assets.resolve(imageRef)` para imágenes de datos, `assets.local('logo.png')` para las de la carpeta del widget. Siempre como `Buffer`, nunca URL. |
| `ctx` | `{ now (redondeado al minuto), locale, timeZone }`. Es la única fuente de tiempo: ESLint prohíbe `Date` en `widgets/`. |

- El SDK trae helpers de formato con `Intl`: `fmt.price`, `fmt.percent`, `fmt.relativeTime`, `fmt.date`.
- **Estados:** el SDK dibuja un tile de error estándar si falta un slot obligatorio con `status: 'error'` o `'unbound'`; el widget decide cómo mostrar `stale` (el SDK ofrece `<StaleBadge>`). Para no cambiar el frame en cada refresh, "stale" se marca con un indicador fijo o una hora absoluta, no con "hace N min".
- `presets` (configuraciones de ejemplo como BTC/USD) quedan **postergados** a después del MVP.

### Provider

```ts
// packages/providers/src/coingecko/manifest.ts — sin código de red
export const manifest = defineProviderManifest({
  id: 'coingecko',
  name: { es: 'CoinGecko', en: 'CoinGecko' },
  auth: apiKey({ optional: true, in: 'header', name: 'x-cg-demo-api-key' }),
  configSchema: z.object({ plan: z.enum(['demo', 'pro']).default('demo') }),
  hosts: ['api.coingecko.com', 'assets.coingecko.com'],
  quota: { perMinute: 30, perMonth: 10_000 },
  provides: [marketQuote],
});

// packages/providers/src/coingecko/index.ts — sólo servidor
export default defineProvider(manifest, {
  fetch: {
    [marketQuote.id]: async ({ query, http, config }) => normalize(await http.get('/simple/price', { ... })),
  },
  mapError: (res) => (res.status === 429 ? rateLimited(res.headers['retry-after']) : undefined),
  testConnection: async ({ http }) => { ... },
});
```

## Decisión 4: qué resuelve el SDK por el autor del plugin

| Qué | Cómo | Patrón | Cuándo |
|---|---|---|---|
| **Esqueleto del fetch** | auth → reintentos → `http` → **validar contra el schema** → mapear errores → snapshot. El provider sólo pide y normaliza. | Template Method | Fase 1 |
| **Timeout y reintentos** | `cockatiel` (o `p-retry`) con `AbortSignal.timeout`. 429 respeta `Retry-After`; otros 4xx y errores de schema no se reintentan; con `oauth2`, un 401 dispara **un** refresh de token antes de ser error de auth. | Decorator | Fase 1 (mínimo), Fase 2 (completo) |
| **Cuota** | Token bucket por `(provider, conexión)` según `quota`, con contador mensual persistido. Si el presupuesto no alcanza, el scheduler estira intervalos y el editor avisa. | Decorator | Fase 2 (antes del primer provider real) |
| **Red restringida** | `http` sólo llega a los `hosts` del manifiesto, por HTTPS; revalida cada redirect; bloquea IPs privadas, loopback y link-local después de resolver DNS; topes de tamaño; inyecta credenciales y las redacta de logs y errores. | Proxy | Fase 1 |
| **Auth** | `apiKey({ in, name })`, `bearer()`, y `oauth2` sobre `oauth4webapi` (Fase 4). Refresh de tokens de a uno por conexión. El provider recibe la credencial aplicada, no el vault. | Strategy | 1 / 4 |
| **Datos compartidos** | Snapshots por `SnapshotKey` compartidos entre widgets. | Flyweight | Fase 1 |
| **Manifiesto separado del runtime** | `manifest.ts` sin red, importable por el editor; `index.ts` sólo servidor. | Facade | Fase 1 |
| Circuit breaker, `fetchBatch`, caché del SDK | **Postergados.** El scheduler ya espacia los pedidos y el store de snapshots ya guarda el último dato válido. | — | Después del MVP |

### Límites honestos de seguridad

- **Widgets:** el lint prohíbe red, Node APIs, `Date`, `dangerouslySetInnerHTML`, `src` que no venga de `assets` y `url()` en estilos; el renderer rechaza elementos y atributos fuera de una lista permitida. El editor sirve una **CSP estricta** (`default-src 'self'; img-src 'self' data: blob:; connect-src 'self'`). El texto de APIs externas se pasa siempre como texto, nunca como markup.
- **Providers:** corren en el mismo proceso que el vault. **Un provider mergeado es código confiable.** La allowlist y la auth del SDK protegen contra errores, no contra un autor malicioso: ESLint no es una frontera de seguridad. Controles reales: CODEOWNERS y revisión obligatoria de `providers/**`, `capabilities/**` y del lockfile; un provider no agrega dependencias sin revisión; CI sin secretos para PRs de forks. Aislar providers en un proceso sin acceso al vault queda como ADR futuro si hace falta.

## Persistencia y evolución de plugins

- Una instancia guardada registra `widgetId`, `widgetVersion`, `config` y, por slot, `{ providerId, connectionId?, query }` (lista si el slot es `many`).
- **Migraciones:** `migrations: { 2: ({ config, bindings }) => ({ config, bindings }) }`. Cubren config **y** bindings (renombrar slots, pasar a `market.quote.v2`). El kit las testea con un fixture de la versión anterior.
- **Plugin quitado o cambiado:** al **leer**, una instancia con widget desconocido o `widgetVersion` más nueva que el código queda como "no disponible": tile placeholder, aviso en el editor, y se conserva al guardar y exportar. Un binding cuyo provider ya no existe o ya no provee la capability queda `unbound`: el scheduler lo saltea y el editor pide reasignarlo. Al **escribir** (API), un id desconocido se rechaza.
- **CI:** falla si un PR quita un widget o provider, quita una capability de `provides` o sube `version` sin migración y fixture de la versión anterior (salvo aprobación explícita del mantenedor).

## Experiencia del contribuidor

1. `pnpm turbo gen widget` (o `provider`, `capability`) crea la carpeta desde una plantilla, la agrega al registro y deja un widget que ya compila y pasa el kit.
2. `pnpm preview <widget>` escribe PNGs con el **renderer real** para cada ejemplo, en tamaños mínimo, por defecto y máximo. El playground del editor (`/playground/:widget`) muestra lo mismo en el navegador.
3. `pnpm --filter @eink/widgets test <id>` corre el kit: ejemplos completo y mínimo, estados stale/error/unbound, glifos faltantes, colores fuera de los tokens del tema, migraciones, y golden images.
4. **Golden images:** se generan y comparan sólo en el contenedor de CI, con tolerancia de píxeles. `pnpm golden:update` las regenera en ese mismo contenedor. CI sube el diff visual como artefacto.
5. Providers: `pnpm record <provider>` graba respuestas pasando por el mismo `http` que redacta credenciales; CI corre gitleaks sobre `recordings/`. El kit verifica datos válidos por capability, 401/429/timeout normalizados y que no se pida ningún host fuera de `hosts`.
6. Cada `assets/` declara la licencia de sus archivos (logos con marca, íconos, fuentes OFL); CI lo verifica.
7. PR con capturas del preview. `docs/plugins.md` y `CONTRIBUTING.md` explican todo con `price` como ejemplo.

## Consecuencias

- Un widget es una carpeta con un componente y un schema; los datos de ejemplo vienen de la capability.
- Todos los plugins se compilan dentro del servidor. Con decenas está bien; con cientos habría que cargarlos de forma perezosa sin cambiar el contrato.
- [ADR-0003](0003-motor-y-proceso-de-render.md) queda acotado a motores que aceptan JSX.

## Preguntas abiertas

- Scope npm (`@eink` es provisorio).
- Idiomas soportados por el producto (RFP: "idioma configurable"). Los nombres van como `{ es, en }` desde el principio.
