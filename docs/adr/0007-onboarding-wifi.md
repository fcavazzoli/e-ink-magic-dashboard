# ADR-0007 — Onboarding y cambio de Wi-Fi

- **Estado:** Pendiente
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §10, §18.3, §18.16; INV-003, INV-017

## Contexto

La Pi 2 no tiene Wi-Fi integrado; se usa un adaptador USB cuyo modelo y soporte de modo AP no se conocen. El RFP no elige flujo principal de onboarding ni cómo mostrar IP/hostname durante el primer setup.

## Lo que se decide ahora

- La contraseña Wi-Fi nunca se guarda en SQLite: va del request a un helper privilegiado con comandos fijos, y el gestor de red del SO la persiste.
- El helper expone sólo operaciones cerradas (`wifi.scan`, `wifi.connect(ssid, psk)`, `wifi.rollback`, `system.reboot`), sin shell genérico (RFP §19.11).
- **Mecanismo del helper [Propuesto]:** servicio systemd como root escuchando en un socket Unix accesible sólo por un grupo dedicado; mensajes JSON; ejecuta `nmcli` (NetworkManager) con `execFile` y argumentos en lista, **nunca** con shell. Valida SSID (1–32 bytes) y PSK (8–63 caracteres imprimibles o 64 hex) y rechaza valores que empiecen con `-`. La PSK nunca se loguea.
- Cambio de Wi-Fi con rollback (Memento, revisión de patrones C11): antes de cambiar, el helper guarda un snapshot opaco del perfil de red activo; prueba el nuevo con timeout; si no hay conectividad o se pierde la LAN, restaura el snapshot. El servidor no interpreta el snapshot, sólo lo guarda y lo devuelve al helper.
- El cambio de Wi-Fi es un comando (`network.wifi.set`) que pasa por el despachador, queda auditado y exige confirmación (INV-017, [ADR-0008](0008-botonera-y-reset.md)).

## Opciones de onboarding a evaluar en Fase 0

1. Ethernet inicial + mDNS (`*.local`) o IP mostrada en pantalla.
2. Modo AP / captive portal, si el adaptador USB lo soporta.
3. Archivo de configuración en la partición boot de la SD.

## Preguntas para tano

- Modelo del adaptador Wi-Fi USB.
- ¿La Pi tendrá Ethernet disponible en el primer arranque?
- ¿Cómo mostrar IP/hostname en el primer setup (texto en LCD/e-paper, QR)?
