# ADR-0007 — Onboarding y cambio de Wi-Fi

- **Estado:** Pendiente
- **Fecha:** 2026-12-04
- **Relacionado:** RFP §10, §18.3, §18.16; INV-003, INV-017

## Contexto

La Pi 2 no tiene Wi-Fi integrado; se usa un adaptador USB cuyo modelo y soporte de modo AP no se conocen. El RFP no elige flujo principal de onboarding ni cómo mostrar IP/hostname durante el primer setup.

## Lo que se decide ahora

- La contraseña Wi-Fi nunca se guarda en SQLite: va del request a un helper privilegiado con comandos fijos, y el gestor de red del SO la persiste.
- El helper expone sólo operaciones cerradas (`wifi.scan`, `wifi.connect(ssid, psk)`, `wifi.rollback`, `system.reboot`), sin shell genérico (RFP §19.11).
- Cambio de Wi-Fi con rollback: guardar el perfil anterior, probar con timeout, restaurar si falla.

## Opciones de onboarding a evaluar en Fase 0

1. Ethernet inicial + mDNS (`*.local`) o IP mostrada en pantalla.
2. Modo AP / captive portal, si el adaptador USB lo soporta.
3. Archivo de configuración en la partición boot de la SD.

## Preguntas para tano

- Modelo del adaptador Wi-Fi USB.
- ¿La Pi tendrá Ethernet disponible en el primer arranque?
- ¿Cómo mostrar IP/hostname en el primer setup (texto en LCD/e-paper, QR)?
