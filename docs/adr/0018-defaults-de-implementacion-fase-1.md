# ADR-0018 — Defaults de implementación de Fase 1

- **Estado:** Propuesto
- **Fecha:** 2026-12-04
- **Relacionado:** [plan](../plan.md); AGENTS.md reglas 2, 3 y 11; [ADR-0003](0003-motor-y-proceso-de-render.md), [ADR-0011](0011-widgets-y-providers-como-plugins.md)

## Contexto

Las cards de Fase 1 necesitan elegir librerías y comportamientos chicos que ningún ADR decide. AGENTS.md (regla 2) pide que cada default reversible quede en un ADR *Propuesto* y no sólo en el plan. Este ADR los junta en un lugar; tano puede cambiar cualquiera sin rehacer la card que lo usa.

## Decisión

Todos **[PROPUESTA]**:

| Tema | Default | Card | Por qué | Alternativa si no sirve |
|---|---|---|---|---|
| Servidor HTTP | Fastify, con schemas Zod en las rutas | 1.25 | Validación y límites de tamaño integrados, liviano, JS puro | `node:http` + router mínimo |
| Logger | pino, con `redact` para credenciales | 1.16 | Logs estructurados, rápido, JS puro, redacción por ruta | Logger propio sobre `console` |
| Configuración del servidor | Archivo JSON (`/etc/magicdashboard/config.json`) + variables de entorno que lo pisan, validado con Zod al arrancar | 1.24 | Editable sin rebuild; un error de config falla al arrancar, no después | Sólo variables de entorno |
| Router del editor | React Router (modo SPA) | 1.28 | Estándar, sin servidor de render | TanStack Router |
| Arrastrar y redimensionar | dnd-kit | 1.29 | Accesible (teclado), mantenido | `react-rnd` |
| Id del provider mock | `mock:<capabilityId>` (p. ej. `mock:market.quote`); devuelve el ejemplo `full`, con opción `variant: 'minimal'` | 1.9 | El editor siempre tiene datos y el id no choca con providers reales | — |
| Decode y resize de imágenes | El puerto `rasterize` del renderer: un SVG con `<image>` al tamaño destino (resvg lee PNG, JPEG, GIF y WebP) + `pngjs` para codificar | 1.20 | Ninguna dependencia nativa nueva en la Pi 2 (regla 11) | `sharp` (prebuild armv7, verificar en 0.7) |
| Borrar el dashboard activo | Se activa el siguiente en el orden; si no queda ninguno, el de bienvenida | 1.18 | El panel nunca queda sin dashboard | — |
| `device.showStatus` | Muestra el dashboard del sistema y vuelve al anterior en el siguiente pedido de refresh, o a los 10 min, lo que pase primero | 1.26 | Con 180 s de cooldown, volver "a los 60 s" no se vería | Volver sólo con otro comando |
| CoinGecko sin API key | El plan demo sin clave no depende del vault: rompe el ciclo vault ↔ provider | 2.8 | Permite un provider real antes de [ADR-0006](0006-autenticacion-y-pairing.md) | Esperar ADR-0006 |

Los defaults del coordinador (ventana de coalescing de 10 s, reintentos 180/360/720 s) están en [ADR-0005](0005-coordinador-de-refresh.md); los del rasterizador, en [ADR-0003](0003-motor-y-proceso-de-render.md); fuentes y temas, en [ADR-0016](0016-fuentes-y-temas.md).

## Consecuencias

- Cada card que usa un default lo enlaza acá. Cambiar uno es editar esta tabla y la card, no el diseño.
- Toda librería nueva sigue la regla 11: JS puro o verificada en armhf (card 0.7).

## Preguntas abiertas

- Ninguna más allá de que tano acepte o cambie cada fila.
