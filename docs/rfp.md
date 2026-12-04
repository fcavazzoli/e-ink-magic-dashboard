# E-Ink Dashboard — Especificación técnica y plan de implementación

> Copia literal del RFP entregado por tano el 2026-12-04. Es la **fuente de verdad** del producto.
> No editar este archivo para registrar decisiones: las decisiones se registran en [`docs/adr/`](adr/README.md).

**Estado:** especificación consolidada para implementación asistida por Claude Code / Codex.  
**Fecha:** 2026-12-01.  
**Idioma de producto:** configurable; documentación en español.  
**Fuente de verdad:** decisiones explícitas de las conversaciones del proyecto, más documentación del hardware. Las propuestas nuevas están marcadas **[PROPUESTA]** y las decisiones pendientes **[PENDIENTE]**.

## 1. Visión y alcance

Construir un dispositivo doméstico de dashboards configurables, de bajo consumo visual, con una pantalla e-paper a color. La Raspberry Pi aloja un backend Node.js que obtiene datos externos, administra conexiones, credenciales y configuración, y controla la presentación. El usuario configura el dispositivo **exclusivamente desde un navegador web** en otro equipo (sin app móvil nativa). La pantalla física presenta información, no es la interfaz de administración.

Objetivos principales:
- Componer múltiples dashboards visualmente atractivos mediante un editor web.
- Incorporar widgets (precio de Bitcoin, clima, correo, GitHub y otras fuentes extensibles).
- Configurar conexiones, credenciales y claves de API en el navegador; procesarlas y almacenarlas de forma segura en el backend.
- Obtener datos periódicamente desde internet sin intervención del usuario.
- Cambiar de dashboard mediante una botonera física de cuatro botones y contemplar un procedimiento de recuperación/reinicio.
- Desarrollar inicialmente con **Raspberry Pi 2 Model B (1 GB RAM)** y pantalla LCD/capacitiva de 7 pulgadas ya disponible, y conectar luego la pantalla e-paper adquirida sin reescribir las capas de dominio/editor.

No objetivos iniciales: aplicación nativa móvil, interacción táctil obligatoria en el dispositivo final, animaciones en e-paper, streaming o actualización en tiempo real de la pantalla física, guardar contraseñas en el frontend, soporte multiusuario público, publicar el dispositivo directamente en internet.

## 2. Hardware confirmado y restricciones

### 2.1 Compras confirmadas

- **Raspberry Pi 2 Model B**, 1 GB RAM. Es la plataforma inicial de ejecución. **No asumir Wi-Fi integrado**: se utilizará un adaptador Wi-Fi USB disponible.
- **Waveshare 7.3inch e-Paper HAT (E)**, E Ink Spectra 6 / E6 full color, controlador HAT/SPI. El usuario confirmó la compra; no confundir con HAT (F), (G) ni con el panel sin controlador.
- Fuente de alimentación 5 V: ya disponible; **verificar corriente y estabilidad antes de conectarla**.
- Pantalla de 7 pulgadas LCD/capacitiva: disponible para el MVP; modelo, interfaz y resolución física exactos **[PENDIENTE]**.
- Carcasa y marco: impresión 3D propia, no comprar un case comercial.
- Botonera: cuatro botones deseados, modelo/cableado aún **[PENDIENTE]**.
- Migración futura a Raspberry Pi Zero: **objetivo de portabilidad**, modelo exacto, memoria, conectividad y compatibilidad de SO **[PENDIENTE]**.

### 2.2 Especificaciones oficiales de Waveshare HAT (E)

| Propiedad | Valor |
|---|---|
| Diagonal | 7.3 pulgadas |
| Resolución | **800 × 480 píxeles** |
| Tecnología | **E Ink Spectra 6, E6 Full Color** |
| Interfaz | **SPI, modo 0** |
| Refresh completo típico | **25 segundos** (puede variar) |
| Intervalo recomendado entre refreshes | **al menos 180 segundos** |
| Temperatura operativa | **0 a 50 °C** |
| Área visible | 160 × 96 mm |
| Dimensiones del panel | 170.20 × 111.20 × 0.91 mm |
| Driver board | 65 × 30.5 mm |
| Alimentación | 3.3 V / 5 V según versión de placa; respetar niveles de E/S compatibles |
| Actualización parcial | **No asumir soporte**: planificar refresh completo |

> **Nota (2026-12-04):** las fuentes no coinciden en el tiempo de refresh: 12 s en la página del producto, ~25 s en la wiki, ~19–20 s medidos por un usuario en el foro de Core Electronics. Se mide en Fase 0 ([ADR-0009](adr/0009-formato-e6-hat-e.md)); el código no fija 25 s salvo en el simulador de desarrollo.

**Advertencias del fabricante:** la pantalla no debe quedar energizada en estado de alto voltaje entre actualizaciones; usar sleep/apagado tras cada refresh. Tras deep sleep, reinicializar antes de refrescar. El fabricante recomienda refrescar al menos una vez cada 24 horas durante uso normal; evitar sol directo, presión y flexión del FPC. Los 25 s de refresh hacen inviable usarla como un monitor convencional.

**Conexión SPI documentada (BCM / pin físico):** MOSI GPIO10 / pin 19; SCLK GPIO11 / pin 23; CE0 GPIO8 / pin 24; DC GPIO25 / pin 22; RST GPIO17 / pin 11; BUSY GPIO24 / pin 18; además de VCC y GND. **Reservar estos GPIO** y evitar colisiones con botones. Confirmar orientación y tensión de la placa antes de energizar.

**Fuentes oficiales:**
- https://www.waveshare.com/wiki/7.3inch_e-Paper_HAT_%28E%29_Manual
- https://www.waveshare.com/product/displays/e-paper/7.3inch-e-paper-hat-e.htm

### 2.3 Consecuencias para el software

1. El sistema debe generar una **imagen estática de 800×480**, independientemente de que la vista previa web sea interactiva.
2. Los datos pueden actualizarse más frecuentemente que la pantalla: **polling ≠ refresh físico**.
3. La vista LCD del MVP es un **adaptador de salida**, no la arquitectura definitiva.
4. El controlador e-paper debe implementar inicialización, transferencia SPI, espera BUSY con timeout, sleep y recuperación de errores.
5. La cuantización de colores/dithering debe ser un paso separado del layout. No asumir que CSS RGB se reproduce fielmente en Spectra 6.
6. No cambiar de pantalla por cada evento de red ni por cada nuevo correo; aplicar límites de frecuencia.
7. La Raspberry Pi 2 es ARM antiguo y limitada en RAM; evitar Chromium en modo kiosk en el dispositivo como dependencia obligatoria del producto final.

## 3. Decisiones de arquitectura y límites

### 3.1 Componentes funcionales acordados

1. **Backend Node.js**: fuente de verdad de configuración, credenciales, proveedores, polling, estados de widgets, dashboards, navegación, jobs, API y administración del dispositivo.
2. **Editor web en navegador**: interfaz React para diseñar dashboards, configurar widgets, proveedores y red, previsualizar y guardar. Es un cliente del backend, no administra secretos por sí mismo.
3. **Renderer de pantalla**: produce el framebuffer estático y lo envía a un dispositivo de salida intercambiable (LCD de desarrollo / e-paper SPI de producción).

**[PROPUESTA]** Implementar el renderer como servicio/proceso separado o módulo ejecutable en la Pi, con una interfaz de salida. La decisión proceso vs módulo debe medirse en Pi 2 y documentarse en ADR.

### 3.2 Diagrama de contexto

```mermaid
flowchart LR
  Browser[Browser remoto / React Editor] <-->|HTTP LAN| API[Node.js API]
  API --> DB[(Configuración y datos locales)]
  API --> Secrets[(Secrets cifrados)]
  API --> Poll[Polling / provider adapters]
  Poll --> External[APIs externas: clima, cripto, GitHub, Google]
  Poll --> Cache[(Snapshot normalizado)]
  API --> Orchestrator[Display Orchestrator]
  Cache --> Orchestrator
  Orchestrator --> Render[Renderer 800x480]
  Render --> LCD[LCD MVP]
  Render --> EPD[e-Paper HAT E SPI]
  Buttons[4 botones GPIO] --> API
  API --> WiFi[Gestor Wi-Fi / SO]
```

### 3.3 Regla fundamental: el browser no controla Linux

El navegador envía peticiones al servidor Node; Node delega operaciones privilegiadas de sistema operativo a un adaptador con permisos restringidos. Nunca exponer ejecución arbitraria de comandos ni entregar credenciales de sistema al frontend. La UI física no participa en el flujo de provisión.

### 3.4 Arquitectura hexagonal / puertos y adaptadores [PROPUESTA]

```text
packages/
  domain/            # Dashboard, Widget, Provider, CredentialRef, DeviceState, eventos
  contracts/         # Tipos compartidos, schemas de validación, DTOs
  ui-renderer/       # Layout + render a imagen + pipeline de color
  provider-sdk/      # Interfaces de conectores y polling
apps/
  server/            # API Node, scheduler, repositorios, seguridad, Wi-Fi
  editor/            # React, editor visual y configuración
  display-agent/     # LCD/EPD driver, GPIO, lifecycle
adapters/
  providers/         # CoinGecko, clima, GitHub, Gmail, mocks
  displays/          # Preview, LCD, Waveshare EPD (E)
  persistence/       # SQLite y almacenamiento cifrado
  network/           # NetworkManager u otro gestor SO
infra/
  systemd/           # Servicios y reinicio
  scripts/           # Instalación, pruebas de hardware, diagnóstico
 docs/
  adr/               # Decisiones técnicas
  api/               # Contratos API
  hardware/          # Pinout y cableado
```

Este layout es una recomendación, no una estructura ya aprobada. La prioridad es mantener interfaces y contratos independientes de hardware.

## 4. Invariantes (normas que la implementación DEBE respetar)

**INV-001 — Configuración browser-first.** Toda configuración normal se realiza desde el navegador, sin app nativa.

**INV-002 — Backend authoritative.** Dashboards, conexiones, credenciales, estado de red y datos persistentes tienen una única fuente de verdad del lado servidor.

**INV-003 — Secretos fuera del frontend.** Ninguna clave de API, contraseña Wi-Fi ni token OAuth se almacena en localStorage, se devuelve en APIs de lectura ni se escribe en logs.

**INV-004 — Independencia del hardware.** La lógica de widgets, proveedores y dashboard no conoce GPIO, SPI, LCD ni comandos específicos del HAT.

**INV-005 — Resolución canónica.** El layout de producción tiene un viewport lógico de **800×480**. La previsualización escala ese viewport; no altera el layout guardado.

**INV-006 — Snapshot reproducible.** Un dashboard se puede renderizar sin conectividad usando su configuración y el último snapshot persistido, con indicadores de antigüedad.

**INV-007 — Refresh controlado.** Ningún evento dispara directamente un refresh de e-paper sin pasar por el coordinador que aplica intervalos y exclusión mutua.

**INV-008 — Sleep obligatorio.** Cada refresh físico termina en sleep/apagado del controlador, aun en rutas de error recuperables.

**INV-009 — GPIO no conflictivos.** Los botones no pueden utilizar pines SPI ni DC/RST/BUSY reservados.

**INV-010 — Proveedores intercambiables.** Un widget consume datos normalizados mediante contratos, sin acoplarse a CoinGecko, Google o cualquier proveedor particular.

**INV-011 — Polling independiente.** La periodicidad de obtención de datos y la periodicidad de actualización visual son configuraciones distintas.

**INV-012 — Operación offline degradada.** La pérdida de internet no impide mostrar el último dashboard ni administrar la configuración local cuando la LAN está disponible.

**INV-013 — Credenciales cifradas en reposo.** El backend cifra credenciales sensibles; la clave maestra no debe residir en el mismo registro de base de datos que los secretos cifrados.

**INV-014 — Sin secretos en exportaciones.** La exportación/importación de dashboards contiene referencias de conexiones, nunca credenciales sin cifrar.

**INV-015 — Un escritor del display.** Sólo un componente puede acceder al HAT SPI a la vez.

**INV-016 — Compatibilidad Pi 2.** La aplicación no debe requerir una arquitectura CPU o consumo de memoria incompatible con Pi 2; la futura Pi Zero requiere pruebas específicas.

**INV-017 — Operaciones destructivas protegidas.** Reinicio, factory reset, borrado de credenciales y cambios de Wi-Fi exigen confirmación y medidas de recuperación.

**INV-018 — UI física de sólo visualización.** El dispositivo final no requiere touch ni teclado; los botones sólo disparan acciones explícitas.

**INV-019 — Modelo versionado.** Los documentos persistidos de dashboard/widget tienen versión y migraciones.

**INV-020 — Configuración validada.** Ninguna entrada del browser o API de proveedor se considera confiable; validar con esquemas y límites.

## 5. Modelo de dominio [PROPUESTA]

> **Nota (2026-12-04):** el modelo canónico (dashboard, instancias, bindings, `SlotState`, snapshots) está en [architecture.md §5](architecture.md#5-contratos-centrales) y reemplaza al borrador de esta sección.

```ts
type DashboardId = string;
type WidgetId = string;
type ProviderId = string;
type ConnectionId = string;

type Dashboard = {
  id: DashboardId;
  schemaVersion: number;
  name: string;
  order: number;
  canvas: { width: 800; height: 480; background: string };
  widgets: WidgetInstance[];
  updatedAt: string;
};

type WidgetInstance = {
  id: WidgetId;
  kind: string;             // bitcoin-price, weather-current, unread-mail, etc.
  layout: { x: number; y: number; w: number; h: number; zIndex: number };
  style: Record<string, unknown>;
  config: Record<string, unknown>;
  binding?: { providerId: ProviderId; connectionId?: ConnectionId; resource?: string };
};

type ProviderAdapter = {
  id: ProviderId;
  capabilities: string[];
  validateConfig(config: unknown): Promise<void>;
  fetch(input: { resource: string; connectionId?: ConnectionId }): Promise<ProviderResult>;
};

type ProviderResult = {
  observedAt: string;
  expiresAt?: string;
  status: 'ok' | 'stale' | 'error';
  data: unknown;            // Schema discriminado por capability
  error?: { code: string; message: string };
};

type DisplayAdapter = {
  capabilities(): { width: number; height: number; colorMode: string };
  initialize(): Promise<void>;
  present(frame: Uint8Array): Promise<void>;
  sleep(): Promise<void>;
  dispose(): Promise<void>;
};
```

No adoptar `Record<string, unknown>` sin validadores específicos por widget/provider; es una representación resumida. Preferir esquemas discriminados con Zod/JSON Schema y tests de compatibilidad.

Entidades adicionales: `DeviceSettings`, `WifiProfile`, `CredentialMetadata`, `PollingJob`, `WidgetDataSnapshot`, `DisplayFrame`, `RefreshHistory`, `AuditEvent`.

## 6. Backend Node.js

### 6.1 Responsabilidades

- Servir la API HTTP y los assets del editor.
- Mantener la configuración y persistencia de dashboards/widgets.
- Registrar proveedores y conexiones con autenticación.
- Gestionar credenciales cifradas y flujos OAuth donde aplique.
- Ejecutar polling con timeouts, backoff, rate limits y caché.
- Normalizar respuestas de proveedores y preservar snapshots.
- Coordinar renders y refreshes sin bloquear la API.
- Exponer salud, estado de red y diagnósticos.
- Integrar el gestor Wi-Fi del SO mediante un adaptador seguro.
- Recibir eventos de la botonera y cambiar el dashboard activo.
- Reiniciar automáticamente ante fallos mediante systemd.

### 6.2 API REST sugerida [PROPUESTA]

| Método | Ruta | Función |
|---|---|---|
| GET | `/api/health` | liveness y versión |
| GET | `/api/device` | hardware, red, pantalla y estado |
| GET | `/api/dashboards` | listar dashboards |
| POST | `/api/dashboards` | crear dashboard |
| GET/PUT/DELETE | `/api/dashboards/:id` | obtener, editar, borrar |
| POST | `/api/dashboards/:id/activate` | activar dashboard |
| POST | `/api/dashboards/:id/preview` | obtener preview renderizado |
| GET | `/api/widgets/catalog` | widgets instalados y esquemas |
| GET | `/api/providers` | proveedores y capacidades |
| POST | `/api/connections` | crear conexión con secreto en request |
| GET | `/api/connections` | listar **sólo metadatos** |
| POST | `/api/connections/:id/test` | probar credenciales |
| DELETE | `/api/connections/:id` | revocar/borrar conexión |
| GET | `/api/data/:widgetId` | último snapshot normalizado |
| GET | `/api/network/status` | estado de conectividad |
| POST | `/api/network/wifi` | configurar Wi-Fi con rollback |
| POST | `/api/device/refresh` | solicitar refresh sujeto a límites |
| POST | `/api/device/reboot` | reinicio protegido |
| POST | `/api/device/factory-reset` | borrado protegido; **no implementar sin política aprobada** |

**Seguridad:** proteger endpoints mutantes, CSRF cuando se use cookie de sesión, rate limiting, validación de origen/host y acceso limitado a LAN. No suponer que la LAN es confiable. Definir autenticación de administración inicial **[PENDIENTE]**.

### 6.3 Polling

- Cada proveedor declara intervalo mínimo permitido y política de cuota.
- Cada instancia/recurso se deduplica: dos widgets con el mismo dato comparten fetch cuando sea posible.
- Timeouts, retry exponencial con jitter y circuit breaker opcional.
- No reintentar indefinidamente errores de autenticación.
- Guardar `observedAt`, `fetchedAt`, `expiresAt`, error sanitizado y último dato válido.
- Notificar al renderer por invalidación de snapshot, no ejecutar refresh físico directo.
- Defaults **[PROPUESTA]**: clima 15–30 min; cripto 5–15 min; correo/GitHub 5–15 min, ajustados a cuotas reales.

### 6.4 Persistencia

**[PROPUESTA]** SQLite en almacenamiento local para dashboards, widgets, conexiones (metadatos), snapshots y jobs. Secretos cifrados a nivel de aplicación, con AES-256-GCM o biblioteca auditada equivalente, nonce único por registro y versionado de claves. Clave maestra en archivo root-owned con permisos mínimos o mecanismo de secretos del SO; documentar límites: en un dispositivo sin TPM, un atacante con acceso root al disco puede potencialmente recuperar la clave. Nunca prometer protección frente a root comprometido.

> **Nota (2026-12-04):** [ADR-0004](adr/0004-persistencia-y-secretos.md) propone que el dueño del archivo de claves sea el usuario del servicio (permisos `0400`), no root: el servicio tiene que leerlo sin escalar privilegios, y ser de root no protege frente a un root comprometido.

Transacciones para cambios de configuración; migraciones incrementales; backup/restauración sin exponer credenciales; escritura atómica para snapshots y frames; política de retención y cuidado de tarjeta SD.

## 7. Conectores de datos

### 7.1 Contrato de proveedor

Cada proveedor debe implementar `capabilities`, `configSchema`, `authStrategy`, `fetch`, `normalize`, `testConnection`, `errorMapping` y `rateLimitPolicy`. Los widgets declaran qué capability consumen, no el proveedor específico.

### 7.2 Integraciones previstas

| Integración | Uso | Auth | Estado |
|---|---|---|---|
| CoinGecko | precio de Bitcoin y otros activos | API key si plan/endpoints la requieren | requerido como ejemplo inicial |
| CoinMarketCap | alternativa para precios | API key según endpoint/plan | opcional |
| Clima | condiciones actuales y pronóstico | depende del proveedor | requerido como capability |
| GitHub | notificaciones/eventos seleccionados | token/OAuth con mínimos scopes | deseado |
| Gmail / Google | contador de no leídos/notificaciones | OAuth 2.0, scopes mínimos | deseado |

**Importante:** para Google y GitHub no pedir contraseña del servicio; usar OAuth o tokens autorizados. Registrar y cifrar refresh tokens, controlar expiración y revocación. **[PENDIENTE]** definir qué eventos se muestran, permisos concretos, y si se permite abrir URLs externas desde el editor.

### 7.3 Datos normalizados [PROPUESTA]

- `market.quote`: símbolo, moneda, precio, cambio porcentual, timestamp.
- `weather.current`: localidad, temperatura, condición, icono semántico, timestamp.
- `weather.forecast`: períodos, máximas/mínimas, probabilidad de lluvia.
- `notifications.summary`: fuente, cantidad no leída, timestamp.
- `github.activity`: tipo, repositorio, título corto, timestamp.

Cada tipo tiene schema, valores opcionales explícitos y representación de errores/stale.

## 8. Editor web React

### 8.1 Principios

- Se abre desde Chrome u otro navegador moderno en un equipo de la misma red.
- La configuración y el editor corren en el navegador; **no requieren Chromium en la Pi**.
- El backend persiste todas las modificaciones.
- El editor presenta el lienzo lógico 800×480, escalado responsivamente.
- WYSIWYG aproximado: la preview RGB puede diferir del resultado Spectra 6; ofrecer **preview cuantizada**.

### 8.2 Funcionalidades

- Listar, crear, duplicar, renombrar, ordenar y eliminar dashboards.
- Agregar widgets desde un catálogo.
- Arrastrar, posicionar, redimensionar y ordenar capas con límites de canvas.
- Configurar estilo, tipografía, tamaño, colores y binding de datos.
- Elegir proveedores, configurar API keys/tokens y probar conexiones.
- Mostrar estado de conexión, permisos, errores y antigüedad de datos.
- Previsualizar en modo LCD y modo e-paper con simulación de paleta.
- Guardar, deshacer/rehacer **[PROPUESTA]**, exportar/importar sin secretos.
- Seleccionar dashboard activo y solicitar refresh manual (respetando límites).
- Configurar Wi-Fi y ver dirección IP/nombre local.

### 8.3 Librerías [CANDIDATAS, NO DECIDIDAS]

React + TypeScript; para editor, `react-grid-layout` o `dnd-kit` según necesidad de grid libre; para estilos, Tailwind CSS y componentes accesibles; para iconos, Lucide; para gráficos, Recharts o Visx; para validación, Zod. **No adoptar gráficos SVG complejos sin verificar el render estático y la cuantización de color.** La elección final depende del renderer offline/headless y del consumo en Pi 2.

### 8.4 Widgets visuales

Tarjetas con jerarquía tipográfica clara, márgenes consistentes, contraste fuerte y paleta limitada. Tipografías legibles a 800×480; iconos sólidos, líneas suficientemente gruesas, evitar sombras sutiles y gradientes complejos que el e-paper no reproduce bien. Estados loading/error/stale y placeholder de datos de ejemplo para el editor.

## 9. Renderer y pipeline de imagen

### 9.1 Pipeline lógico

```mermaid
flowchart TD
  A[Dashboard config + snapshots] --> B[Layout 800x480]
  B --> C[Render RGBA/RGB estático]
  C --> D[Color transform Spectra 6]
  D --> E[Dithering opcional + validación]
  E --> F[Codificación compatible con driver Waveshare]
  F --> G[DisplayAdapter.present]
  G --> H[Esperar BUSY con timeout]
  H --> I[Sleep]
```

**[PENDIENTE]** verificar con demos oficiales el formato exacto de framebuffer y orden de canales/packing para HAT (E); la wiki menciona un formato de imagen de 24 bits no estándar. No inventar el encoding: primero reproducir el demo oficial y después encapsular su conversión.

### 9.2 Estrategias de render [PROPUESTA]

A. **HTML/CSS a imagen mediante Chromium headless:** buena fidelidad React, pero potencialmente pesado en Pi 2 / Pi Zero. No elegir sin benchmark.  
B. **Renderer raster propio** (Canvas/Skia/Pillow/etc.) a partir de un schema compartido: mayor portabilidad y control, menor fidelidad automática con React.  
C. **Render remoto en browser/editor y subir imagen:** no es suficiente para actualizaciones autónomas sin navegador; sólo sirve como preview o mecanismo complementario.

**Recomendación de implementación:** primero definir `renderDashboard(config, snapshots): Image800x480`, con fixtures y pruebas visuales; hacer benchmark de memoria/tiempo y elegir motor. Si Node no puede renderizar eficazmente en Pi 2, usar worker de Python/Pillow para rasterización o un motor nativo ligero sin romper los contratos del backend.

### 9.3 Coordinador de refresh

Máquina de estados: `IDLE -> PREPARING -> RENDERING -> TRANSFERRING -> WAITING_BUSY -> SLEEPING -> IDLE`; ante error `ERROR -> RECOVERING -> IDLE/DEGRADED`.

- Debounce/coalescing de múltiples cambios.
- Intervalo mínimo físico **180 s** por defecto; no permitir menor sin validación explícita del hardware.
- No iniciar segundo refresh hasta finalizar el anterior.
- Comparar hash de frame; evitar refresh redundante cuando sea apropiado, pero cumplir política de mantenimiento/actualización recomendada por fabricante.
- Tras boot, recuperar último dashboard persistido; si falta red, renderizar datos cacheados.
- Timeout BUSY y reintentos limitados; no dejar hardware encendido indefinidamente.
- **[PROPUESTA]** refresco programado de mantenimiento al menos cada 24 h mientras esté en operación normal, según recomendaciones Waveshare.

### 9.4 Modo LCD de desarrollo

Un `DisplayAdapter` para el LCD muestra el mismo frame 800×480 (escalado o letterbox si su resolución difiere). El modo de desarrollo puede simular los 25 s y 180 s o desactivar esa simulación mediante flag explícito; los tests de scheduler siempre deben cubrir las restricciones reales. El touch no es requisito ni mecanismo de administración.

## 10. Red, onboarding y descubrimiento

### 10.1 Experiencia deseada

En primer arranque, el usuario necesita descubrir la IP o un hostname tipo `dispositivo.local` y abrirlo en el navegador. Tras configurar el Wi-Fi, el dispositivo se conecta a internet y comienza polling. **No afirmar que mDNS o el modo AP funcionan sin validación del dongle y el SO.**

### 10.2 Flujos [PROPUESTA]

**Con Ethernet inicial:** la Pi obtiene IP por DHCP; publica mDNS si disponible; el navegador accede al servidor, configura Wi-Fi y prueba conexión.

**Sin Ethernet inicial:** comprobar si el adaptador USB soporta AP; si lo soporta, ofrecer captive portal o AP de provisión. Alternativa: configuración de Wi-Fi mediante archivo seguro en SD o conexión Ethernet temporal. **[PENDIENTE]** seleccionar flujo principal de onboarding.

### 10.3 Seguridad de Wi-Fi

El browser transmite SSID/password por un canal protegido cuando sea posible; Node recibe el secreto, lo pasa a un helper privilegiado limitado y el gestor de red del SO lo persiste con permisos adecuados. No duplicar innecesariamente la contraseña Wi-Fi en SQLite. Evitar enviar el secreto por HTTP abierto en redes no confiables: para el primer setup definir un mecanismo de emparejamiento, sesión y protección del canal **[PENDIENTE]**.

Cambio de Wi-Fi: guardar estado anterior, probar conexión con timeout y restaurar configuración anterior si se pierde acceso; documentar cómo recuperar el equipo sin pantalla de administración.

## 11. Botonera física (4 botones)

> **Nota (2026-12-04):** los botones son **hardware opcional** (tano no tiene botonera hoy). Cada acción de esta tabla es un comando que también se dispara desde el editor o la API. Pines: lista única en [`hardware/pinout.md`](hardware/pinout.md); GPIO con `gpiomon` ([ADR-0008](adr/0008-botonera-y-reset.md)).

**[PROPUESTA, asignación a confirmar]**

| Botón | Pulsación corta | Pulsación larga |
|---|---|---|
| B1 | Dashboard anterior | — |
| B2 | Dashboard siguiente | — |
| B3 | Refresh manual solicitado | — |
| B4 | Mostrar estado/diagnóstico | Reinicio seguro (con confirmación o umbral largo) |

**[PENDIENTE]** diferenciar claramente *reboot*, *hard reset* y *factory reset*. En las conversaciones se solicitó “hard reset”; no interpretar automáticamente como borrado total de datos. Un apagado forzado puede corromper la SD: preferir reinicio ordenado del SO. Un factory reset, si se incluye, debe exigir secuencia de botones difícil de activar accidentalmente y tener política de borrado explícita.

GPIO con resistencias pull-up/down apropiadas, debounce por software, edge detection, timeouts, tratamiento de pulsaciones simultáneas, tests con GPIO simulado. No usar GPIO8/10/11/17/24/25 reservados por HAT E. Confirmar otros pines libres y condiciones eléctricas del hardware elegido.

## 12. Despliegue y portabilidad

### 12.1 Sistema operativo

**[PENDIENTE]** versión exacta de Raspberry Pi OS compatible con Raspberry Pi 2 B y Node.js ARM. Verificar si la placa es la revisión ARMv7 correspondiente, arquitectura `armhf`, librerías nativas, soporte de SPI, kernel y disponibilidad de Node LTS compatible. No dar por sentado que cualquier Node moderno ni navegador headless funciona en Pi 2 o Pi Zero original (ARMv6).

### 12.2 Servicios [PROPUESTA]

- `dashboard-server.service`: Node HTTP/API + scheduler.
- `dashboard-display.service`: worker de render y display si se separa en proceso.
- `dashboard-buttons.service`: opcional si el agente GPIO se separa.
- `network-manager`: servicio del SO, fuera del proceso Node.

Systemd: restart on failure, logs estructurados sin secretos, usuario de servicio sin privilegios; acceso SPI/GPIO mediante grupos y helper restringido para Wi-Fi/reboot. Graceful shutdown debe dormir el panel.

### 12.3 Matriz de compatibilidad

| Entorno | Backend | Editor remoto | Renderer | Display |
|---|---|---|---|---|
| PC de desarrollo | Sí | Sí | mock | preview/archivo |
| Raspberry Pi 2 + LCD 7” | Sí | Sí | sí, benchmark | LCD |
| Raspberry Pi 2 + Waveshare E | Sí | Sí | sí | SPI EPD |
| Raspberry Pi Zero futura | A validar | Sí | a validar | SPI EPD |

La compatibilidad con Pi Zero es un **criterio arquitectónico**, no una promesa de performance ni de soporte binario hasta elegir modelo.

## 13. Seguridad y privacidad

- Exposición LAN por defecto; no abrir puertos al internet público.
- Autenticación de administrador, sesión y pairing inicial **[PENDIENTE]**.
- Cifrado autenticado de secretos, control de acceso a archivo de clave y backups.
- OAuth con scopes mínimos, CSRF `state`, PKCE cuando aplique, revocación y renovación.
- No incluir tokens en URL, query params, logs, analytics, errores ni snapshots.
- CORS restrictivo, límites de request, sanitización de textos externos renderizados.
- Evitar SSRF: los providers sólo acceden a hosts configurados/permitidos.
- Secretos redactados en UI (`configured: true`, `last4` si aplica) y reemplazo explícito.
- No permitir comandos shell arbitrarios desde APIs administrativas.
- Logs locales con retención y política de rotación.
- Documentar threat model: atacante en LAN, robo de SD, servicio externo comprometido, acceso físico al dispositivo.

## 14. Observabilidad y resiliencia

- Health endpoints diferenciados para servidor, red, providers y display.
- Métricas: tiempo de render, duración refresh, fallos SPI/BUSY, uso RAM/CPU, última actualización por widget, errores de auth, conectividad.
- Snapshot persistido para mostrar datos viejos con badge de stale.
- Watchdog de procesos, recuperación tras cortes de energía y migraciones de DB con backup.
- Diagnóstico local accesible desde browser incluso sin internet.
- Logs estructurados con correlación por job y render.

## 15. Testing y criterios de aceptación

### 15.1 Tests automáticos

- Unit: validación de dashboard/layout, proveedores, normalización, cifrado, scheduler y política de refresh.
- Contract: cada adapter cumple el mismo contrato, incluyendo timeouts, auth inválida y stale.
- API: CRUD, permisos, payload inválido, redacción de secretos y CSRF.
- Visual: golden images 800×480 para widgets/temas, cuantización y clipping.
- Integration: SQLite, provider mocks, Wi-Fi mock, botones mock y display mock.
- E2E: navegador edita dashboard, servidor persiste, worker genera imagen y display mock la recibe.
- Hardware: SPI demo Waveshare, BUSY timeout, sleep/re-init, render a pantalla real, botones sin colisión GPIO.

> **Nota (2026-12-04):** los botones son hardware opcional ([ADR-0008](adr/0008-botonera-y-reset.md)): el mock de botones y la prueba de colisión GPIO sólo aplican si hay botonera, y quedan fuera del camino crítico del MVP ([plan](plan.md), card 2.18).

### 15.2 Escenarios obligatorios

1. Primer arranque sin credenciales externas: dashboard de bienvenida y URL/IP de administración cuando sea posible.
2. Editor crea dashboard con precio BTC y clima; se persiste y aparece en LCD.
3. Sin internet: permanece el último frame/snapshot con estado stale.
4. API key inválida: error visible en editor, sin secretos en logs.
5. Se cambia de dashboard con botones; el e-paper respeta cooldown.
6. Llegan múltiples actualizaciones mientras el HAT refresca; se coalescen y no hay SPI concurrente.
7. Reinicio durante refresh: proceso arranca de forma segura y reinicializa panel.
8. Cambio Wi-Fi fallido: rollback y acceso de recuperación.
9. Exportar dashboard no exporta credenciales.
10. Mismo dashboard renderizado en mock, LCD y HAT sin cambios en modelo de dominio.

> **Nota (2026-12-04):** en el escenario 5, "con botones" pasa a ser "desde el editor o la API; con botones cuando estén instalados". Los botones son opcionales ([ADR-0008](adr/0008-botonera-y-reset.md)).

### 15.3 Criterios de salida del MVP [PROPUESTA]

- Backend Node estable en Pi 2 con Wi-Fi USB y arranque automático.
- Editor remoto permite crear y activar al menos dos dashboards.
- Al menos dos widgets funcionales: BTC vía CoinGecko y clima vía un proveedor seleccionado.
- Persistencia local y credenciales cifradas.
- Frame 800×480 generado de forma determinista.
- LCD existente muestra el frame.
- Navegación por botones o GPIO mock hasta adquirir botonera.
- Provider mock + tests E2E offline.
- Adaptador Waveshare integrado después de validar demo oficial, sin reescritura del editor/backend.

> **Nota (2026-12-04):** la navegación del MVP es desde el editor o la API; con botones cuando estén instalados. Los botones y su mock salen del camino crítico ([ADR-0008](adr/0008-botonera-y-reset.md), [plan](plan.md)).

## 16. Backlog por componente (títulos de cards)

### Backend / plataforma

- Inicializar monorepo TypeScript y contratos compartidos.
- Definir schema versionado de dashboards y widgets.
- Implementar CRUD de dashboards.
- Implementar repositorio SQLite y migraciones.
- Implementar vault de credenciales cifradas.
- Implementar registro de proveedores y conexiones.
- Implementar scheduler de polling.
- Implementar cache y snapshots normalizados.
- Implementar API de administración y autenticación.
- Implementar gestor de Wi-Fi con rollback.
- Implementar descubrimiento mDNS / visualización de IP.
- Implementar health, logs y diagnósticos.
- Configurar systemd y scripts de instalación.

### Proveedores

- Implementar contrato ProviderAdapter y tests de conformidad.
- Implementar proveedor mock offline.
- Implementar CoinGecko market quote.
- Implementar proveedor meteorológico.
- Implementar integración GitHub notifications.
- Implementar OAuth y Gmail unread summary.
- Implementar rate limits, reintentos y errores normalizados.

### Editor web

- Implementar shell React y navegación.
- Implementar catálogo de dashboards.
- Implementar editor de canvas 800×480.
- Implementar drag/drop, resize y capas.
- Implementar catálogo de widgets y formularios por schema.
- Implementar configuración de proveedores y secretos.
- Implementar preview RGB y simulación E6.
- Implementar estado de datos stale/error.
- Implementar pantalla de setup de Wi-Fi.
- Implementar gestión de dashboard activo.

### Renderer / hardware

- Definir contrato de render estático.
- Implementar renderer mock PNG.
- Implementar adapter LCD 7 pulgadas.
- Implementar paleta y dithering Spectra 6.
- Validar demo oficial Waveshare HAT E.
- Implementar driver SPI Waveshare HAT E.
- Implementar state machine de refresh y sleep.
- Implementar cola de refresh con cooldown.
- Implementar GPIO para cuatro botones.
- Implementar reinicio ordenado y recuperación.
- Validar portabilidad a Raspberry Pi Zero elegida.

### QA / operaciones

- Implementar pruebas de contratos.
- Implementar pruebas E2E con mocks.
- Implementar golden image tests.
- Implementar benchmark RAM/CPU en Pi 2.
- Implementar pruebas de fallos de red y SPI.
- Documentar wiring, instalación y recovery.
- Documentar threat model y checklist de seguridad.

## 17. Orden de implementación recomendado

**Fase 0 — Spike de hardware:** identificar revisión exacta de Pi 2, sistema operativo, adaptador Wi-Fi, LCD y fuente; habilitar SPI; ejecutar demo oficial Waveshare y medir refresh real; decidir pines libres. Evita construir sobre supuestos de compatibilidad.

**Fase 1 — Vertical slice sin hardware:** modelos + SQLite + mock provider + renderer PNG 800×480 + API + editor mínimo que crea dashboard y produce preview.

**Fase 2 — MVP LCD en Pi 2:** despliegue systemd, adaptador LCD, Wi-Fi USB, onboarding, CoinGecko, clima, credenciales cifradas, tests E2E.

**Fase 3 — E-paper real:** encoder E6, driver SPI, sleep/reinit, cooldown, cuantización, pruebas visuales y benchmark de refresh.

**Fase 4 — Interacciones e integraciones:** cuatro botones, GitHub, Google/Gmail OAuth, mejoras del editor y recuperación segura.

**Fase 5 — Portabilidad:** seleccionar modelo Pi Zero, medir recursos, ajustar build ARM y sustituir componentes pesados si hace falta.

## 18. Decisiones pendientes que NO deben inventar los agentes

1. Modelo/revisión exacta de Raspberry Pi Zero objetivo.
2. Modelo, conexión y resolución de LCD de 7 pulgadas.
3. Modelo del adaptador Wi-Fi USB y soporte AP.
4. Fuente 5 V: amperaje, cableado y estabilidad.
5. Botonera exacta, asignación final de acciones y GPIO libres.
6. Versión de Raspberry Pi OS y Node compatible con hardware real.
7. Motor de render (HTML headless vs raster nativo) después de benchmark.
8. Formato binario E6 y librería oficial de referencia para el HAT (E).
9. Proveedor meteorológico, cuota y modelo de ubicación.
10. Modelo de autenticación de administración y primer pairing.
11. Diseño seguro de TLS/setup inicial en LAN.
12. Política de factory reset vs reboot y recuperación de Wi-Fi.
13. Intervalos finales de polling por proveedor y refresh por dashboard.
14. Política de temas, tipografías, composición y catálogo inicial de widgets.
15. Política de exportación, backup y recuperación de claves.
16. Forma de mostrar IP/hostname en LCD/e-paper durante primer setup.

**Regla para agentes:** antes de implementar una decisión pendiente con impacto en seguridad, hardware o arquitectura, crear un ADR o solicitar definición. Se pueden elegir defaults reversibles para avanzar, documentándolos como propuestas.

## 19. Instrucciones para Claude Code / Codex

1. Leer este documento completo antes de generar código.
2. Mantener separadas decisiones confirmadas, propuestas y pendientes.
3. Implementar primero contratos y mocks, luego hardware.
4. No conectar el editor directamente con SPI, GPIO, NetworkManager ni secretos persistidos.
5. No introducir dependencias pesadas sin medir consumo en Pi 2.
6. No asumir que el HAT E funciona como un framebuffer HDMI ni que soporta refresh parcial.
7. Todo cambio de API/schema requiere validación, migración y tests.
8. Cada nueva integración implementa el contrato de proveedor y tests de conformidad.
9. Cada nueva pantalla implementa DisplayAdapter; no duplicar la lógica de dashboard.
10. Añadir tests y documentación junto con cada card.
11. Para comandos de sistema privilegiados, usar helpers acotados, nunca shell genérico.
12. Respetar el intervalo de refresh y el sleep del panel incluso durante pruebas de integración.
13. Si una decisión contradice un invariante, detenerse y proponer un ADR.
14. No afirmar compatibilidad con Pi Zero sin test en el modelo elegido.
15. Para cada PR/card, indicar: alcance, contrato modificado, tests, riesgo hardware y criterios de aceptación.

## 20. Registro de decisiones y procedencia

### Confirmado por conversaciones del proyecto

- Navegador web como único medio de administración; React en el editor.
- Backend Node.js que concentra trabajo y persistencia.
- Credenciales de proveedores configurables y cifradas.
- Widgets de Bitcoin, clima, GitHub y Google/Gmail.
- Abstracción común de proveedores.
- Dashboards visualmente cuidados y pantalla a color.
- Múltiples dashboards y navegación física.
- Desarrollo inicial en Pi 2 de 1 GB + Wi-Fi USB + LCD existente.
- Portabilidad futura a Pi Zero + e-paper.
- HAT E Waveshare comprado; fuente 5 V ya disponible; carcasa impresa en 3D.
- Deseo de cuatro botones y función de reset (semántica aún pendiente).

### Confirmado por documentación del fabricante

- Waveshare HAT E, 800×480, E6 full color, SPI, refresh típico 25 s, precauciones de sleep y refresh.

### Propuesto por este documento, no aprobado previamente

- Monorepo, SQLite, endpoints REST concretos, estado de renderer, librerías candidatas, intervalos de polling, arquitectura hexagonal, asignación de botones y fases de entrega.

---

**Fin de especificación.** Este documento es un punto de partida ejecutable para diseño y desarrollo, no una afirmación de que todos los detalles abiertos ya estén resueltos.
