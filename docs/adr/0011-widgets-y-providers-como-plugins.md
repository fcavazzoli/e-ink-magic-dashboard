# ADR-0011 — Widgets y providers como plugins

- **Estado:** Aceptado (tano, 2026-12-04). Reemplaza a [ADR-0002](0002-estructura-de-paquetes.md). Incluye las correcciones de la [revisión de 10 revisores](../review-2026-12-04.md). Propuesto: generación de formularios del editor (`z.toJSONSchema` + rjsf)
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §5, §7, §8.4, §9.2; INV-003, INV-004, INV-006, INV-010, INV-014, INV-019, INV-020; [ADR-0003](0003-motor-y-proceso-de-render.md), [ADR-0015](0015-paquete-types-y-dependencias.md), [ADR-0016](0016-fuentes-y-temas.md); [revisión de patrones](../design-patterns.md)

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
packages/types/                   # @magicdashboard/types: SlotState, Theme, Ctx, ImageRef, Frame... (ADR-0015)
packages/fonts/                   # @magicdashboard/fonts: fuentes OFL subset, emoji SVG y su metadata (ADR-0016)
packages/sdk/                     # @magicdashboard/sdk: entradas sdk/widget, sdk/provider, sdk/manifest (sin runtime)
packages/plugin-testing/          # @magicdashboard/plugin-testing: kit de tests y golden images
packages/widgets/                 # @magicdashboard/widgets
  package.json
  src/index.ts                    # registro, ordenado alfabéticamente (lo edita el generador)
  src/price/
    index.tsx                     # defineWidget(...)
    fixtures.ts                   # opcional: casos propios además de los ejemplos de la capability
    assets/                       # PNG/SVG propios, con LICENSE o campo de licencia
    __golden__/                   # imágenes de referencia de los tests
    price.test.ts
    README.md
packages/providers/               # @magicdashboard/providers
  package.json                    # exports: "." (runtime, sólo servidor) y "./manifest" (navegador)
  src/index.ts                    # registro de runtimes
  src/manifest.ts                 # registro de manifiestos
  src/coingecko/
    manifest.ts                   # id, nombre, auth, hosts, quota, configSchema, capabilities (importa sólo sdk/manifest)
    index.ts                      # defineProvider(manifest, ...) — sólo servidor
    recordings/                   # respuestas HTTP grabadas y redactadas
    coingecko.test.ts
packages/capabilities/
  src/market-quote.ts             # defineCapability(...) + ejemplos
```

- El registro (`index.ts`) es una lista explícita que el compilador verifica, ordenada alfabéticamente para que dos PRs no choquen en la misma línea.
- Los límites entre carpetas los hace cumplir ESLint (`eslint-plugin-boundaries` + `no-restricted-imports`). Tabla de dependencias: ver [ADR-0015](0015-paquete-types-y-dependencias.md) y [architecture §4](../architecture.md#4-estructura-del-repo); reemplaza a la tabla anterior, que no tenía lugar para `Theme`, `Frame`, `SlotState` ni las fuentes.
- Tocar un widget re-testea el paquete `widgets` entero (Turborepo cachea por paquete). En local, `vitest --changed`.

## Decisión 2: los widgets son JSX puro renderizado con Satori

| Alternativa | Resultado |
|---|---|
| **A.** Componente JSX puro, CSS que soporta Satori | **Elegida.** El mismo componente se dibuja en el DOM del editor y en el servidor (Satori → SVG → bitmap). |
| **B.** Función de dibujo sobre Canvas | Descartada: cada widget calcula posiciones y cortes de texto a mano. |
| **C.** HTML completo con Chromium headless | Sólo como motor de respaldo si Satori no rinde en la Pi 2 ([ADR-0003](0003-motor-y-proceso-de-render.md)); acepta el mismo JSX. |

### Reglas de Satori que el SDK documenta y el kit verifica

Según el README de Satori 0.64.x (versión exacta fijada en el lockfile): layout con flexbox y grid (motor Taffy), bordes, `border-radius`, transforms, opacidad, `lineClamp` y `textOverflow: ellipsis` (sólo sobre texto plano sin elementos inline), fuentes TTF/OTF/WOFF/WOFF2.

- Componentes **puros**: sin hooks ni estado.
- **Estilos inline** (`style={{...}}`), no `className`.
- `<img>` siempre con `width` y `height`.
- **No hay fuentes del sistema**: sólo las de `packages/fonts` (subsets Latin extendido + símbolos usados como ₿, °, ▲▼; [ADR-0016](0016-fuentes-y-temas.md)). Un glifo que no está en las fuentes sale como cuadrado vacío; el kit lo detecta.
- **Emoji** sólo desde un set de SVG empaquetado en `packages/fonts` (sin CDN: el render tiene que funcionar offline). Se agrega cuando un widget lo necesite ([ADR-0016](0016-fuentes-y-temas.md)).
- El editor dibuja cada widget dentro de un contenedor con un **reset CSS igual al de Satori** (`display: flex`, `box-sizing: border-box`, `margin: 0`, `overflow: hidden`) y carga las **mismas fuentes** con `@font-face`. La preview exacta la genera el servidor.

## Decisión 3: widget y provider se conectan por capabilities y slots

### Capability

Este bloque y los de widget compilan con `tsc --strict --exactOptionalPropertyTypes` y Zod 4 junto con los tipos de [architecture §5](../architecture.md#5-contratos-centrales) (verificado 2026-12-04).

```ts
// packages/capabilities/src/capability.ts — @magicdashboard/capabilities (zod, types)
import { z } from 'zod';
import { imageRefSchema, type Binding, type CapabilityId, type SnapshotKey } from '@magicdashboard/types';

export type Capability<Q extends z.ZodObject, D extends z.ZodType> = {
  id: CapabilityId;
  query: Q;
  data: D;
  examples: { full: z.input<D>; minimal: z.input<D> };
};

export const defineCapability = <Q extends z.ZodObject, D extends z.ZodType>(c: {
  id: string; query: Q; data: D; examples: { full: z.input<D>; minimal: z.input<D> };
}): Capability<Q, D> => ({ ...c, id: c.id as CapabilityId });

// JSON con claves ordenadas, después de aplicar defaults: {symbol:'BTC'} y {symbol:'BTC', currency:'USD'} dan la misma clave
const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v !== null && typeof v === 'object'
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`
    : JSON.stringify(v);

export const snapshotKey = <Q extends z.ZodObject, D extends z.ZodType>(
  cap: Capability<Q, D>,
  binding: Pick<Binding, 'providerId' | 'connectionId' | 'query'>,
): SnapshotKey =>
  canonical({
    providerId: binding.providerId,
    capabilityId: cap.id,
    connectionId: binding.connectionId ?? null,
    query: cap.query.parse(binding.query),
  }) as SnapshotKey;

// packages/capabilities/src/market-quote.ts
export const marketQuote = defineCapability({
  id: 'market.quote',
  query: z.object({
    symbol: z.string().regex(/^[A-Z0-9]{1,10}$/).describe('Ticker en mayúsculas (BTC, ETH).'),
    currency: z.string().regex(/^[A-Z]{3,5}$/).default('USD').describe('ISO 4217 o ticker (USD, EUR, BTC).'),
  }),
  data: z.object({
    symbol: z.string(),
    price: z.number(),
    currency: z.string(),
    change: z.object({ '1h': z.number(), '24h': z.number(), '7d': z.number() }).partial()
      .describe('Variación porcentual por ventana. Cada provider llena las que tenga.'),
    icon: imageRefSchema.optional(),
  }),
  examples: {
    full: {
      symbol: 'BTC', price: 97_250.5, currency: 'USD',
      change: { '1h': 0.42, '24h': -1.85, '7d': 6.3 },
      icon: { url: 'https://assets.coingecko.com/coins/images/1/large/bitcoin.png', w: 64, h: 64 },
    },
    minimal: { symbol: 'BTC', price: 97_250.5, currency: 'USD', change: {} },
  },
});
```

- Los **ejemplos** de la capability alimentan los fixtures de todos los widgets, el kit de providers y un **provider mock automático** por capability, con id `mock:<capabilityId>` (p. ej. `mock:market.quote`), que devuelve el ejemplo `full`; las variantes van en el id: `mock:<capabilityId>:minimal`, `:error` y `:slow` ([ADR-0018](0018-defaults-de-implementacion-fase-1.md), Propuesto): un widget nuevo no necesita escribir fixtures para empezar, y el editor siempre tiene datos de ejemplo.
- **Evolución:** sólo cambios aditivos (campos de datos opcionales; campos de consulta con default). Un cambio incompatible es una capability nueva (`market.quote.v2`) que puede traer `fromV1(query)`. La v1 queda en el repo mientras algún widget o provider la use. Agregar o cambiar una capability requiere revisión del mantenedor (CODEOWNERS).
- **Serialización canónica de la consulta:** `snapshotKey()` aplica los defaults del schema (`cap.query.parse`) y serializa `{ providerId, capabilityId, connectionId, query }` como JSON con las claves ordenadas. `{symbol:'BTC'}` y `{symbol:'BTC', currency:'USD'}` son la misma clave. Es la única función que arma una `SnapshotKey`.
- **Formularios del editor [PROPUESTA]:** el editor genera los formularios de `config`, de la consulta de cada slot y del `configSchema` de un provider con `z.toJSONSchema(schema, { target: 'draft-07', io: 'input' })` (`io: 'input'` para que los campos con default sean opcionales) y los dibuja con rjsf usando un validador propio que envuelve el schema Zod (`safeParse`), porque `@rjsf/validator-ajv8` compila con `new Function` y la CSP estricta lo bloquea. La validación que vale es la de Zod en el servidor.

### Widget

```ts
// packages/sdk/src/widget.ts — entrada sdk/widget (types, capabilities)
import { z } from 'zod';
import type { Capability } from '@magicdashboard/capabilities';
import type { Ctx, ImageRef, SlotState, Theme } from '@magicdashboard/types';

export { z }; // los widgets importan z desde acá (architecture §4)

type JsxElement = unknown; // Satori acepta cualquier árbol tipo React

export type Slot<C extends Capability<z.ZodObject, z.ZodType>, Many extends boolean> = {
  capability: C; many: Many; max?: number; optional: boolean;
};
// Sobrecargas: el literal de `many` decide si el widget recibe un SlotState o una lista
export function slot<C extends Capability<z.ZodObject, z.ZodType>>(capability: C, opts?: { optional?: boolean }): Slot<C, false>;
export function slot<C extends Capability<z.ZodObject, z.ZodType>>(capability: C, opts: { many: true; max: number; optional?: boolean }): Slot<C, true>;
export function slot(capability: Capability<z.ZodObject, z.ZodType>, opts: { many?: boolean; max?: number; optional?: boolean } = {}) {
  return { capability, many: opts.many ?? false, optional: opts.optional ?? false, ...(opts.max === undefined ? {} : { max: opts.max }) };
}

type SlotValue<S> = S extends Slot<infer C, infer Many>
  ? [Many] extends [true] ? SlotState<z.output<C['data']>>[] : SlotState<z.output<C['data']>>
  : never;

// assets devuelve un src opaco: data URI en el servidor (precargado, síncrono para Satori), blob/URL del mismo origen en el editor
export type Assets = { resolve(ref: ImageRef): string | null; local(file: string): string };

export type Size = { w: number; h: number };
export type WidgetDefinition<S extends Record<string, Slot<Capability<z.ZodObject, z.ZodType>, boolean>>, Cfg extends z.ZodObject> = {
  id: string;
  version: number;
  name: { es: string; en: string };
  data: S;
  config: Cfg;
  size: { min: Size; default: Size; max: Size };
  freshness: { maxAgeMs: number };
  migrations?: Record<number, (old: { config: unknown; bindings: unknown }) => { config: unknown; bindings: unknown }>;
  render: (props: {
    data: { [K in keyof S]: SlotValue<S[K]> };
    config: z.output<Cfg>;
    size: Size;
    theme: Theme;
    assets: Assets;
    ctx: Ctx;
  }) => JsxElement;
};
export const defineWidget = <S extends Record<string, Slot<Capability<z.ZodObject, z.ZodType>, boolean>>, Cfg extends z.ZodObject>(
  w: WidgetDefinition<S, Cfg>,
) => w;

// Registro que se inyecta en core (validación) y en renderer
export type AnyWidget = WidgetDefinition<Record<string, Slot<Capability<z.ZodObject, z.ZodType>, boolean>>, z.ZodObject>;
export type WidgetRegistry = { get(widgetType: string): AnyWidget | undefined; list(): readonly AnyWidget[] };
```

```tsx
// packages/widgets/src/price/index.tsx
import { marketQuote } from '@magicdashboard/capabilities';
import { defineWidget, slot, z } from '@magicdashboard/sdk/widget';

export default defineWidget({
  id: 'price',
  version: 1,
  name: { es: 'Precio de un activo', en: 'Asset price' },
  data: { quote: slot(marketQuote) },
  config: z.object({ changeWindow: z.enum(['1h', '24h', '7d']).default('24h') }),
  size: { min: { w: 160, h: 90 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  render: ({ data, config, theme }) => {
    const q = data.quote;
    if (q.status !== 'ok' && q.status !== 'stale') return null; // el SDK dibuja error/unbound/loading antes de llamar
    const change: number | undefined = q.value.change[config.changeWindow];
    const color = (change ?? 0) >= 0 ? theme.colors.positive : theme.colors.negative;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', color: theme.colors.fg }}>
        <span>{q.value.price}</span>
        {change === undefined ? null : <span style={{ color }}>{change}</span>}
      </div>
    );
  },
});

// packages/widgets/src/ticker/index.tsx — varios activos
export default defineWidget({
  id: 'ticker', version: 1, name: { es: 'Ticker', en: 'Ticker' },
  data: { quotes: slot(marketQuote, { many: true, max: 6 }) },
  config: z.object({}),
  size: { min: { w: 160, h: 60 }, default: { w: 400, h: 80 }, max: { w: 800, h: 160 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  render: ({ data }) => /* data.quotes: SlotState<...>[] */ null,
});
```

En la verificación con `tsc` el `render` de `price` devuelve un objeto con los mismos campos en lugar de JSX. En el widget real los números pasan por `fmt.price` y `fmt.percent`.

Lo que recibe `render`:

| Prop | Contenido |
|---|---|
| `data.<slot>` | `SlotState` ([architecture §5](../architecture.md#5-contratos-centrales)): `unbound`, `loading`, `ok` (`value`, `observedAt`), `stale` (`value`, `observedAt`, `lastError?`) o `error` (`error`, sin valor). Con `many: true`, una lista de `SlotState`. |
| `config` | Config validada del widget. |
| `size` | `{ w, h }` en píxeles del canvas 800×480. |
| `theme` | Tokens semánticos del `DisplayProfile` (`fg`, `bg`, `muted`, `positive`, `negative`, `accent`, `warning`) y fuentes. |
| `assets` | Imágenes resueltas: `assets.resolve(imageRef)` para imágenes de datos (`string \| null`), `assets.local('logo.png')` para las de la carpeta del widget (`string`). Devuelven un `src` **opaco**: en el servidor, un data URI ya cargado (Satori es síncrono y nunca descarga nada); en el editor, una URL `blob:` o del mismo origen. El widget nunca arma ni modifica ese `src`. |
| `ctx` | `{ now, locale, timeZone }`. `now` está redondeado al minuto y es `null` si el reloj no está sincronizado ([architecture §5](../architecture.md#reloj-no-sincronizado)). Es la única fuente de tiempo: ESLint prohíbe `Date` en `widgets/`. |

- El SDK trae helpers de formato con `Intl`, que reciben `ctx` para el locale y la zona: `fmt.price(ctx, n, currency)`, `fmt.percent(ctx, n)`, `fmt.time(ctx, iso)`, `fmt.date(ctx, iso)`. No hay `relativeTime`: "hace N min" cambiaría el frame en cada refresh.
- **Estados** (reglas completas en [architecture §5, "Reglas de `SlotState`"](../architecture.md#reglas-de-slotstate)):
  - Un slot es **obligatorio** salvo que se declare `slot(cap, { optional: true })`. Si un slot obligatorio está en `unbound`, `loading` o `error`, el SDK dibuja el tile estándar correspondiente **sin llamar a `render`**: el widget sólo recibe `ok` y `stale` en sus slots obligatorios. Un slot opcional puede llegar en cualquier estado.
  - `error` significa **sin valor**. Si un pedido falla y hay un valor anterior, el slot queda `stale` con `lastError`.
  - `stale` se calcula al renderizar, por slot, con el `freshness.maxAgeMs` del widget.
  - **Slots `many`:** el widget recibe siempre la lista, cada ítem con su propio `SlotState`. Un slot `many` obligatorio sólo produce el tile estándar si la lista está vacía o si **ningún** ítem está en `ok` o `stale`.
  - El paso `Snapshot` → `SlotState` es una función pura `toSlotState(snapshot | undefined, binding | null, maxAgeMs, ctx)` en `sdk/widget`: binding `null` → `unbound`; sin snapshot o sin `value` ni `lastError` → `loading`; sin `value` con `lastError` → `error`; con `value` → `ok` o `stale` (con `lastError` si el último pedido falló).
  - El widget decide cómo mostrar `stale` (el SDK ofrece `<StaleBadge>`). Para no cambiar el frame en cada refresh, "stale" se marca con un indicador fijo o una hora absoluta, no con "hace N min".
- `presets` (configuraciones de ejemplo como BTC/USD) quedan **postergados** a después del MVP.

### Provider

Los snippets de provider muestran la forma; sus firmas (`defineProviderManifest`, `apiKey`, `defineProvider`, `ProviderError`, el `http` que recibe el provider) son **salida** de la card del SDK de providers, que las agrega a este ADR ya compiladas. `sdk/manifest` y `sdk/provider` re-exportan `z`, igual que `sdk/widget`.

```ts
// packages/providers/src/coingecko/manifest.ts — sin código de red
import { defineProviderManifest, apiKey } from '@magicdashboard/sdk/manifest';
import { marketQuote } from '@magicdashboard/capabilities';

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

- **Widgets:** el lint prohíbe red, Node APIs, `Date`, `dangerouslySetInnerHTML`, `src` o `url()` en estilos cuyo valor no venga de `assets.resolve`/`assets.local`; el renderer rechaza elementos y atributos fuera de una lista permitida. El editor sirve una **CSP estricta** (`default-src 'self'; img-src 'self' data: blob:; connect-src 'self'`). El texto de APIs externas se pasa siempre como texto, nunca como markup.
- **Providers:** corren en el mismo proceso que el vault. **Un provider mergeado es código confiable.** La allowlist y la auth del SDK protegen contra errores, no contra un autor malicioso: ESLint no es una frontera de seguridad. Controles reales: CODEOWNERS y revisión obligatoria de `providers/**`, `capabilities/**` y del lockfile; un provider no agrega dependencias sin revisión; CI sin secretos para PRs de forks. Aislar providers en un proceso sin acceso al vault queda como ADR futuro si hace falta.

## Persistencia y evolución de plugins

- Una instancia guardada registra `instanceId`, `widgetType`, `widgetVersion`, `layout`, `config` y, por slot, `{ providerId, connectionId?, query }` (lista si el slot es `many`).
- **Migraciones:** `migrations: { 2: ({ config, bindings }) => ({ config, bindings }) }`. Cubren config **y** bindings (renombrar slots, pasar a `market.quote.v2`). El kit las testea con un fixture de la versión anterior.
- **Plugin quitado o cambiado:** al **leer**, una instancia con widget desconocido o `widgetVersion` más nueva que el código queda como "no disponible": tile placeholder, aviso en el editor, y se conserva al guardar y exportar. Un binding cuyo provider ya no existe o ya no provee la capability queda `unbound`: el scheduler lo saltea y el editor pide reasignarlo. Al **escribir** (API), un id desconocido se rechaza.
- **CI:** falla si un PR quita un widget o provider, quita una capability de `provides` o sube `version` sin migración y fixture de la versión anterior (salvo aprobación explícita del mantenedor).

## Experiencia del contribuidor

1. `pnpm turbo gen widget` (o `provider`, `capability`) crea la carpeta desde una plantilla, la agrega al registro y deja un widget que ya compila y pasa el kit.
2. `pnpm preview <widget>` escribe PNGs con el **renderer real** para cada ejemplo, en tamaños mínimo, por defecto y máximo. El playground del editor (`/playground/:widget`) queda **postergado**: `pnpm preview` cubre a los contribuidores.
3. `pnpm --filter @magicdashboard/widgets test <id>` corre el kit de `packages/plugin-testing`: ejemplos completo y mínimo, estados loading/stale/error/unbound, glifos faltantes, colores fuera de los tokens del tema, migraciones, y golden images.
4. **Golden images:** se generan y comparan sólo en el contenedor de CI, con tolerancia de píxeles. `pnpm golden:update` las regenera en ese mismo contenedor. CI sube el diff visual como artefacto.
5. Providers: `pnpm record <provider>` graba respuestas pasando por el mismo `http` que redacta credenciales; CI corre gitleaks sobre `recordings/`. El kit verifica datos válidos por capability, 401/429/timeout normalizados y que no se pida ningún host fuera de `hosts`.
6. Cada `assets/` declara la licencia de sus archivos (logos con marca, íconos, fuentes OFL); CI lo verifica.
7. PR con capturas del preview. `docs/plugins.md` y `CONTRIBUTING.md` explican todo con `price` como ejemplo.

## Consecuencias

- Un widget es una carpeta con un componente y un schema; los datos de ejemplo vienen de la capability.
- Todos los plugins se compilan dentro del servidor. Con decenas está bien; con cientos habría que cargarlos de forma perezosa sin cambiar el contrato.
- [ADR-0003](0003-motor-y-proceso-de-render.md) queda acotado a motores que aceptan JSX.

## Preguntas abiertas

- Scope npm: resuelto, `@magicdashboard` (tano, 2026-12-04).
- Idiomas soportados por el producto (RFP: "idioma configurable"). Los nombres van como `{ es, en }` desde el principio.
