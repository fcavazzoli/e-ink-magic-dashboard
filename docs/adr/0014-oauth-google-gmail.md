# ADR-0014 — OAuth de Google para Gmail en un dispositivo de LAN

- **Estado:** Pendiente
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §7.2, §13; INV-003; [ADR-0011](0011-widgets-y-providers-como-plugins.md); [revisión](../review-2026-12-04.md) F6

## Contexto

El flujo normal de OAuth redirige al dispositivo después del login. Google pone estas restricciones:

- Los clientes web sólo aceptan redirect URIs **HTTPS** con un dominio de TLD público; no aceptan IPs ni `*.local`.
- El redirect a `localhost` (loopback) no sirve tal cual: el navegador está en otra máquina, no en la Pi.
- Los scopes de lectura de Gmail son **restringidos**: una app en modo "Testing" emite refresh tokens que **vencen a los 7 días**, y publicarla requiere verificación de Google.
- El device flow (TV / entrada limitada) no admite ningún scope de Gmail: la lista de scopes permitidos de la [documentación de Google](https://developers.google.com/identity/protocols/oauth2/limited-input-device) no incluye ninguno. Además, `gmail.readonly` y `gmail.metadata` son scopes **restringidos**.
- El flujo "copiar y pegar" fuera de banda (OOB) ya no está soportado por Google.

GitHub no tiene este problema: ofrece device flow y tokens de acceso personales con permisos finos.

## Opciones

1. **Cliente "desktop" con loopback:** el editor abre el login, Google redirige a `http://127.0.0.1:<puerto>` en la máquina del usuario (que falla), y el usuario pega esa URL en el editor, que se la pasa a la Pi para canjear el código. Pegar la URL de loopback no está documentado por Google como uso soportado: es frágil y puede dejar de funcionar.
2. **Relay HTTPS público** que recibe el redirect y se lo reenvía al dispositivo. Requiere operar un servicio.
3. **Proyecto de Google Cloud propio del usuario** con su cliente OAuth, documentado paso a paso.
4. **Usar IMAP con contraseña de aplicación** (no OAuth). El RFP pide no usar contraseñas del servicio.

## Restricciones mientras esté pendiente

- El widget de Gmail y su provider no se implementan.
- La estrategia `oauth2` del SDK se construye para GitHub primero (Fase 4).

## Preguntas para tano

- ¿Cuál opción? ¿Es aceptable renovar el token cada 7 días mientras la app no esté verificada?
