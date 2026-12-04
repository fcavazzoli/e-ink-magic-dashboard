# Revisión de la arquitectura: patrones de diseño y escalabilidad

- **Fecha:** 2026-12-04
- **Pedido de tano:** re-evaluar toda la arquitectura propuesta, verificar si usa los mejores patrones para el problema y si escala, después de leer el [catálogo de refactoring.guru](https://refactoring.guru/design-patterns/catalog) (22 patrones).
- **Base:** [RFP](rfp.md), [arquitectura](architecture.md), [ADR-0011](adr/0011-widgets-y-providers-como-plugins.md).
- **Nota:** este documento registra el razonamiento de la revisión. Los nombres y contratos finales están en architecture.md y en los ADRs; algunos puntos se ajustaron después con la [revisión de 10 revisores](review-2026-12-04.md) (por ejemplo, qué se posterga en el MVP).

## 1. Qué problema estamos resolviendo

Sacando los detalles, el sistema hace cuatro cosas:

1. **Junta datos** de muchas fuentes externas, cada una con su API, auth, cuota y fallas.
2. **Los compone** en una imagen estática 800×480, según dashboards que el usuario diseña.
3. **La muestra** en una pantalla lenta y delicada (12 a 25 s por refresh según la fuente, se mide en Fase 0; ≥180 s entre refreshes, sleep obligatorio), o en un LCD.
4. **Reacciona** a eventos: datos nuevos, cambios del editor, botones, timers, red.

Y una cualidad que tano marcó como prioritaria: **que otros devs agreguen widgets y providers con PRs chicos y sin conocer el resto del sistema.**

### En qué tiene que escalar

No es un sistema con carga de usuarios: es un dispositivo con un administrador. Las dimensiones que importan son otras.

| Dimensión | Qué crece | Qué se rompe si no se diseña bien |
|---|---|---|
| Catálogo | Cantidad de widgets y providers | N widgets × M providers = N·M integraciones; PRs que tocan código compartido |
| Dominios de datos | Tipos de datos (precio, clima, calendario, transporte…) | Contratos que se rompen entre sí |
| Instancias | Widgets por dashboard, dashboards por dispositivo | CPU y RAM de la Pi 2 al renderizar; cuotas de APIs externas |
| Salidas | LCD, HAT (E), otras pantallas futuras, Pi Zero | Combinaciones inválidas (paleta de e-paper en LCD, cooldown de LCD en e-paper) |
| Contribuidores | Personas que no conocen el código | Resiliencia, auth y seguridad reimplementadas mal en cada provider |
| Acciones | Botones, API, timers que disparan operaciones | Lógica duplicada entre botón y endpoint; operaciones peligrosas sin control |

## 2. Veredicto sobre lo propuesto hasta ahora

**Lo que está bien y se mantiene:**

- Puertos y adaptadores, con el dominio sin conocer hardware (INV-004).
- Capabilities como contrato entre widgets y providers (ADR-0011). Es el corazón del diseño y es un **Bridge**: ver §3.
- Widgets como funciones puras (`({ data, config, size, theme, assets, ctx }) → JSX`): sin red y sin secretos.
- Un único coordinador dueño del display (INV-015).

**Lo que faltaba o estaba mal resuelto (los cambios de §4):**

1. La resiliencia de los providers (timeout, reintentos, rate limit, caché) quedaba "en el scheduler", sin forma definida. Cada contribuidor la iba a reimplementar o a ignorar.
2. La auth (API key, OAuth2 con refresh de tokens) quedaba a cargo de cada provider. OAuth hecho a mano por terceros es exactamente lo que no queremos revisar en un PR.
3. No había nada que garantizara que adaptador de pantalla, paleta, dithering y cooldown fueran **combinaciones compatibles**.
4. Todo el dashboard se renderizaba de una vez: un widget roto rompía el frame entero, y un dato nuevo obligaba a re-renderizar todo en la Pi 2.
5. El polling era "por widget": con muchos widgets, gasta cuota y CPU aunque la pantalla se refresque cada 15 minutos.
6. Botones, API y timers llamaban directo a funciones. La asignación de botones está **[PENDIENTE]** en el RFP, así que tiene que ser configurable.
7. El paquete `providers` mezclaba metadatos (que el editor necesita) con código de servidor (que no debe llegar al navegador).

## 3. Los 22 patrones, uno por uno

Leyenda: ✅ se usa · ➕ se agrega con esta revisión · ⚪ sólo en una forma liviana · ❌ no se usa, con motivo.

En TypeScript varios patrones clásicos se implementan con funciones y objetos literales en lugar de jerarquías de clases. Es la misma idea con menos código, que es lo que piden las reglas del proyecto.

### Creacionales

| Patrón | Veredicto | Dónde y por qué |
|---|---|---|
| **Factory Method** | ⚪ | `defineWidget()`, `defineProvider()`, `defineCapability()` son fábricas: el SDK crea el objeto completo (con validación y metadatos) a partir de lo mínimo que escribe el autor. No hace falta jerarquía de clases. |
| **Abstract Factory** | ➕ | **`DisplayProfile`**: cada salida (archivo, LCD, HAT E) produce una **familia compatible**: pipeline de color (paleta, cuantización, dithering, encoding), política de refresh (cooldown 0 s vs 180 s, mantenimiento 24 h) y tema por defecto, más el adaptador que lo acompaña (sólo lo tiene el coordinador; las partes puras las usan también el editor y la preview, [ADR-0012](adr/0012-display-profile.md)). Antes de este cambio esas piezas vivían en tres paquetes y nada impedía mezclarlas mal. Es justo el problema que resuelve este patrón. |
| **Builder** | ⚪ | Sólo en tests (builders de dashboards y fixtures). En producción los objetos se arman con schemas Zod y defaults; un Builder agregaría clases sin necesidad. |
| **Prototype** | ⚪ | "Duplicar dashboard" (RFP §8.2) y **presets** de widgets (ej. `price` con preset BTC/USD y ETH/USD): se clona un documento inmutable con `structuredClone` y se regeneran ids. No hace falta interfaz `clone()`. |
| **Singleton** | ❌ | Que haya un solo coordinador (INV-015) lo garantiza la **raíz de composición** del servidor (`main.ts` crea una instancia y la inyecta), no un Singleton global, que complica los tests. La exclusión real del bus SPI entre procesos se asegura con un lock a nivel SO. |

### Estructurales

| Patrón | Veredicto | Dónde y por qué |
|---|---|---|
| **Adapter** | ✅ | Cada **provider** es un Adapter: traduce la API de CoinGecko, OpenWeather, etc. a una capability. También los **adaptadores de display** traducen un `Frame` al formato del dispositivo. |
| **Bridge** | ✅ (se hace explícito) | Es el patrón central del sistema de plugins. Hay dos dimensiones independientes: **qué se muestra** (widget) y **de dónde vienen los datos** (provider). Sin Bridge serían N·M clases (`PrecioCoinGecko`, `PrecioCMC`…). La capability es la interfaz de "implementación" que las une: N + M piezas en lugar de N·M. El mismo razonamiento separa **dashboard** de **pantalla**: N dashboards × K pantallas sin combinaciones. |
| **Composite** | ⚪ | Dentro de un widget, los componentes JSX ya forman un árbol: el SDK ofrece primitivas (`Card`, `Stat`, `Delta`, `Sparkline`, `Icon`) para componer widgets consistentes y legibles en e-paper. A nivel dashboard, el layout queda plano (x, y, w, h) como pide el RFP. Si más adelante hacen falta grupos, se agrega un widget contenedor sin cambiar el modelo. El **frame final** sí se arma como composición de "tiles" por widget (ver Flyweight/Proxy). |
| **Decorator** | ➕ | **Resiliencia de providers como capas apilables** alrededor de `fetch`: `timeout → retry con backoff y jitter → rate limit → circuit breaker → caché → log sin secretos`. El autor del provider escribe sólo el camino feliz; el SDK lo envuelve. Cada capa se testea sola y el orden queda definido en un solo lugar. Era el punto 1 de §2. |
| **Facade** | ✅ | El **SDK** es una fachada para contribuidores: `defineWidget`/`defineProvider` esconden scheduler, vault, renderer y caché. Para el editor, la API HTTP es la fachada del servidor. Cuidado conocido: que el SDK no se vuelva un "god object". Se divide en entradas chicas (`sdk/widget`, `sdk/provider`, `sdk/manifest`); el kit de tests es un paquete aparte, `packages/plugin-testing`, para no crear un ciclo con el renderer ([ADR-0015](adr/0015-paquete-types-y-dependencias.md)). |
| **Flyweight** | ⚪ | La Pi 2 tiene 1 GB. Se comparte lo intrínseco: fuentes cargadas una vez, imágenes (logos) decodificadas y cacheadas por hash, y **un snapshot por `(provider, capability, query, conexión)`** compartido por todos los widgets que lo usan (RFP §6.3). No hace falta la maquinaria completa del patrón, sólo cachés con clave por contenido. |
| **Proxy** | ➕ | 1) El cliente `http` que recibe cada provider es un **proxy de protección**: sólo permite los `hosts` declarados (anti-SSRF), inyecta credenciales y redacta logs. El provider nunca usa `fetch` global. 2) **Caché de render por widget**: un proxy delante del renderer devuelve el tile ya renderizado si `hash(widget, versión, config, datos, tamaño, tema)` (postergado hasta el benchmark) no cambió. |

### De comportamiento

| Patrón | Veredicto | Dónde y por qué |
|---|---|---|
| **Chain of Responsibility** | ⚪ | Los middlewares HTTP (auth, CSRF, rate limit, validación) ya son una cadena en el framework web. No se inventa nada propio. |
| **Command** | ➕ | **Acciones del dispositivo como comandos**: `dashboard.next`, `dashboard.prev`, `display.refresh`, `device.showStatus`, `device.reboot`. Un botón (si hay), un endpoint o una tarea del sistema **emiten un comando**; no llaman funciones. Los timers internos del coordinador no: son parte de su máquina de estados ([ADR-0005](adr/0005-coordinador-de-refresh.md)). Así la asignación de botones (pendiente en el RFP) es configuración, cada comando queda en el `AuditEvent`, y los destructivos (INV-017) exigen confirmación en un solo lugar. |
| **Iterator** | ❌ | Recorrer dashboards en orden (siguiente/anterior circular) es aritmética de índices. Un Iterator agregaría complejidad sin beneficio. |
| **Mediator** | ✅ (acotado) | El **coordinador de refresh** es un Mediator entre poller, editor, botones, timers, renderer y display: ninguno se habla directo. Riesgo conocido: que se vuelva un god object. Por eso sólo **decide cuándo** refrescar; qué renderizar lo resuelve el renderer, y cómo presentarlo, el `DisplayProfile`. |
| **Memento** | ➕ | 1) **Cambio de Wi-Fi con rollback** (RFP §10.3): se guarda el perfil anterior antes de cambiar y se restaura si falla. 2) **Último snapshot válido** de cada dato (INV-006). 3) **Deshacer/rehacer en el editor**: historial de documentos inmutables del dashboard. Es más simple que deshacer con Commands. |
| **Observer** | ➕ | **Bus de eventos tipado en el servidor**: `snapshot.updated`, `dashboard.changed`, `dashboard.activated`, `command.issued`, `network.changed`. El poller publica y no sabe quién escucha; el coordinador, el historial y el canal de eventos del editor (SSE) se suscriben. Desacopla los módulos y se testea publicando eventos. |
| **State** | ⚪ | El coordinador tiene una máquina de estados (RFP §9.3). La página del patrón advierte que con pocos estados estables es demasiado. Se implementa como **unión discriminada + tabla de transiciones** (una función pura `transition(state, ctx, input, nowMono) → { state, ctx, effects }`, [ADR-0005](adr/0005-coordinador-de-refresh.md)), que el compilador verifica de forma exhaustiva y se testea sin hardware. No una clase por estado. |
| **Strategy** | ✅ | Algoritmos intercambiables: **dithering** (ninguno, Floyd–Steinberg, ordenado), **motor de render** (Satori+resvg, Chromium), **auth de providers** (`apiKey`, `bearer`, `oauth2`). Con funciones de primera clase alcanza con pasar la función. La auth como Strategy del SDK resuelve el punto 2 de §2: OAuth se implementa **una vez**, con refresh y revocación de tokens. |
| **Template Method** | ✅ (por composición) | El SDK define el esqueleto de un fetch: validar query → aplicar auth → llamar al provider → **validar la respuesta contra el schema de la capability** → mapear errores → guardar snapshot. El provider sólo completa el paso "llamar y normalizar". No puede saltearse la validación. Se hace con funciones, no con herencia. |
| **Visitor** | ❌ | Las operaciones sobre un dashboard (exportar sin secretos, migrar, juntar los datos que necesita) recorren una lista plana con un `switch` exhaustivo sobre uniones discriminadas. Visitor tendría sentido con un árbol de muchos tipos de nodo, y no es el caso. |

## 4. Cambios concretos a la arquitectura

| # | Cambio | Patrón | Resuelve |
|---|---|---|---|
| C1 | Capas de resiliencia en el SDK alrededor de cada provider | Decorator | Contribuidores sin reimplementar timeout, reintentos ni rate limit |
| C2 | Cliente `http` con allowlist de hosts, inyección de credenciales y redacción | Proxy | SSRF, secretos en logs, revisión de PRs de terceros |
| C3 | Auth como estrategias del SDK: `apiKey`, `bearer`, `oauth2` | Strategy | OAuth bien hecho una vez para GitHub, Gmail y los que vengan |
| C4 | `DisplayProfile` que fabrica adaptador + pipeline de color + política de refresh + tema | Abstract Factory | Combinaciones inválidas; agregar una pantalla nueva es agregar un perfil |
| C5 | Render por widget en tiles, con caché por hash y aislamiento de errores | Proxy + composición | Un widget roto muestra un tile de error y no rompe el frame; la Pi 2 sólo re-renderiza lo que cambió |
| C6 | Bus de eventos tipado en el servidor | Observer | Poller, editor, coordinador e historial desacoplados |
| C7 | Acciones como comandos; botones → comandos por configuración | Command | Asignación de botones pendiente, auditoría, confirmación de destructivos |
| C8 | Polling **por demanda**: claves compartidas entre widgets, intervalo según la cuota del provider y la frescura que pide el widget (fórmula corregida en [architecture §6](architecture.md#6-flujos-principales)), dashboards inactivos a ritmo bajo. `fetchBatch` postergado | Flyweight (snapshot compartido) | Cuotas de APIs y CPU al crecer la cantidad de widgets |
| C9 | Cada provider exporta un **manifiesto** sin código de servidor (id, nombre, schemas, tamaños) y un **runtime** aparte (`render` o `fetch`). El editor importa sólo manifiestos de providers | Facade | Que no llegue código de servidor ni librerías de red al navegador |
| C10 | Máquina de estados del coordinador como tabla de transiciones pura | State (liviano) | Tests exhaustivos de refresh sin hardware ni esperas |
| C11 | Wi-Fi con rollback e historial de undo como snapshots inmutables | Memento | RFP §10.3 y §8.2 sin lógica inversa por operación |
| C12 | Sin Singletons: raíz de composición + lock de SPI a nivel SO | — | Testeabilidad y INV-015 |

### Cómo queda el flujo con los cambios

```mermaid
flowchart LR
  subgraph Plugins["Plugins (carpetas)"]
    W[Widgets<br/>JSX puro]
    P[Providers<br/>Adapter]
  end
  subgraph SDK
    D[Capas: timeout, retry,<br/>rate limit, caché<br/>Decorator]
    H[http con allowlist<br/>Proxy]
    A[Auth: apiKey / oauth2<br/>Strategy]
  end
  subgraph Server
    S[Scheduler por demanda]
    Snap[(Snapshots compartidos<br/>Flyweight)]
    Bus{{Bus de eventos<br/>Observer}}
    Cmd[Comandos<br/>Command]
    C[Coordinador<br/>Mediator + tabla de estados]
    R[Render por tile + caché<br/>Proxy]
    DP[DisplayProfile<br/>Abstract Factory]
  end
  P --> D --> H --> Ext[APIs externas]
  A --> H
  S --> P
  D --> Snap -->|snapshot.updated| Bus
  Btn[Botones / API / sistema] --> Cmd --> Bus
  Bus --> C --> R --> DP --> Out{{Archivo / LCD / HAT E}}
  W --> R
  Snap --> R
```

## 5. ¿Escala?

| Dimensión | Con esta arquitectura |
|---|---|
| Catálogo | Un widget o provider nuevo es una carpeta. N widgets + M providers, sin N·M (Bridge). Resiliencia, auth y seguridad vienen del SDK. |
| Dominios de datos | Una capability nueva es un archivo en `capabilities`, con evolución sólo aditiva. Es el único punto que pide revisión del mantenedor. |
| Instancias | Snapshots compartidos, polling por demanda y render por tile con caché: el costo crece con **lo que cambia**, no con la cantidad de widgets. El límite real lo pone el benchmark en Pi 2 (ADR-0003). |
| Salidas | Una pantalla nueva es un `DisplayProfile` nuevo. Dashboards y widgets no cambian (RFP §15.2.10). |
| Contribuidores | El SDK hace imposible saltearse validación, allowlist y redacción de secretos. La revisión de un PR de terceros se concentra en el render y la normalización. |
| Acciones | Una acción nueva es un comando nuevo; cualquier disparador (botón, API, tarea del sistema) la puede usar sin duplicar lógica. Los timers internos del coordinador (coalescing, cooldown, backoff, mantenimiento) no emiten comandos: son parte de su máquina de estados ([ADR-0005](adr/0005-coordinador-de-refresh.md)). |

**Lo que no escala y se acepta:**

- Todos los plugins se compilan dentro del servidor. Con decenas está bien; con cientos habría que cargarlos de forma perezosa. El contrato no cambia.
- Un solo proceso Node en la Pi. Es suficiente para un dispositivo de un usuario; si el render bloquea la API, se mueve a un worker (ADR-0003) sin cambiar contratos.
- Instalar plugins sin PR queda fuera de alcance (ADR-0011, Decisión 1).

## 6. Qué se evita a propósito

Las reglas del proyecto piden el camino más seguro y simple. Por eso:

- No hay jerarquías de clases para patrones que en TypeScript son funciones (Strategy, Template Method, Factory Method).
- No hay Visitor, Iterator ni Singleton: el problema no los necesita.
- State se implementa como tabla de transiciones y no como una clase por estado.
- El Composite a nivel dashboard (grupos anidados) queda para cuando haga falta.

## 7. Estado

Aprobada por tano el 2026-12-04 con los 12 cambios. Dónde quedó cada uno:

| Cambios | Documento |
|---|---|
| Vista general | [architecture.md](architecture.md) |
| C1, C2, C3, C8, C9 (SDK de plugins) | [ADR-0011](adr/0011-widgets-y-providers-como-plugins.md), Decisión 4 |
| C4, C5 (DisplayProfile, render por tile) | [ADR-0012](adr/0012-display-profile.md), [ADR-0003](adr/0003-motor-y-proceso-de-render.md) |
| C6, C7, C10 (bus, comandos, tabla de estados) | [ADR-0005](adr/0005-coordinador-de-refresh.md) |
| C12 (sin Singletons, lock de SPI) | [architecture.md §7](architecture.md#7-seguridad) |
| C7 (botones → comandos) | [ADR-0008](adr/0008-botonera-y-reset.md) |
| C11 (Memento) | [ADR-0007](adr/0007-onboarding-wifi.md) (Wi-Fi), architecture.md §6 (deshacer en el editor) |
| Orden de implementación | [plan.md](plan.md) |
| Reglas para agentes | [AGENTS.md](../AGENTS.md) |
