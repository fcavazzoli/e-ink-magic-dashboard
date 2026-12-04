# ADR-0006 — Autenticación de administración, pairing y TLS en LAN

- **Estado:** Pendiente
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §6.2, §10.3, §13, §18.10, §18.11; INV-003, INV-017

## Contexto

El editor administra secretos y operaciones destructivas. El RFP dice que no se debe suponer que la LAN es confiable, pero no define cómo se autentica el administrador ni cómo se protege el primer setup.

## Restricciones mientras esté pendiente

- El servidor escucha sólo en la LAN; nunca se expone a internet.
- No se implementan `reboot`, `factory-reset` ni cambio de Wi-Fi.
- Las rutas mutantes se escriben detrás de un middleware de auth (al principio, permisivo y marcado con un TODO que apunta a este ADR), para que agregar auth después no requiera tocar cada ruta.

## Opciones a evaluar

1. Contraseña de administrador definida en el primer setup + cookie de sesión `HttpOnly`, `SameSite=Strict`, CSRF token.
2. Código de pairing mostrado en la pantalla física (LCD/e-paper) que el usuario ingresa en el navegador, luego sesión como en 1.
3. TLS con certificado autofirmado generado en el dispositivo (advertencia del navegador) vs HTTP en LAN.

## Preguntas para tano

- ¿Contraseña, código en pantalla, o ambos?
- ¿Se acepta HTTP en la LAN para el uso normal, o se exige HTTPS autofirmado?
- ¿Cuántos administradores? (El RFP excluye multiusuario público.)
